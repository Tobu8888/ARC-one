import { useState, useCallback, useRef, useEffect } from 'react'
import { createPublicClient, http, encodeFunctionData, decodeFunctionResult } from 'viem'
import { arcMainnetChain, arcTestnetChain } from '@/chainConfig'
import { ARCONE_INVOICE_ABI } from '@/contracts/ArconeInvoice'
import type { InvoiceData } from '@/contracts/ArconeInvoice'
import { getChainConfig } from '@/chainConfig'

const INVOICES_PER_CALL = 50   // getInvoice reads bundled into one multicall
const MAX_INVOICES = 500       // newest invoices checked per load

const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11' as const

const MULTICALL3_ABI = [
  {
    name: 'aggregate3',
    type: 'function',
    stateMutability: 'view',
    inputs: [{ name: 'calls', type: 'tuple[]', components: [{ name: 'target', type: 'address' }, { name: 'allowFailure', type: 'bool' }, { name: 'callData', type: 'bytes' }] }],
    outputs: [{ name: 'returnData', type: 'tuple[]', components: [{ name: 'success', type: 'bool' }, { name: 'returnData', type: 'bytes' }] }],
  },
] as const

function makeClient(chainId: number) {
  const cfg = getChainConfig(chainId)
  const chain = chainId === 5042 ? arcMainnetChain : arcTestnetChain
  return createPublicClient({ chain, transport: http(cfg.rpc) })
}

// ---- RPC: newest invoice ids, straight from the contract's counter ----
// Ids run 1..invoiceCount, so no log scan is needed. The wallet filter happens
// after the invoices are read: an open-link invoice only gets its payer when it
// is paid, so the creation log cannot tell who paid it.
async function fetchInvoiceIds(chainId: number, contract: string): Promise<{ ids: bigint[]; capped: boolean }> {
  const count = Number(await makeClient(chainId).readContract({
    address: contract as `0x${string}`, abi: ARCONE_INVOICE_ABI, functionName: 'invoiceCount',
  }) as bigint)
  const ids = Array.from({ length: Math.min(count, MAX_INVOICES) }, (_, i) => BigInt(count - i))
  return { ids, capped: count > MAX_INVOICES }
}

// ---- Multicall3: read invoices in bundles ----
async function fetchAllInvoiceData(chainId: number, contract: string, ids: bigint[]): Promise<InvoiceData[]> {
  if (ids.length === 0) return []
  const client = makeClient(chainId)

  const calls = ids.map(id => ({
    target: contract as `0x${string}`,
    allowFailure: true,
    callData: encodeFunctionData({ abi: ARCONE_INVOICE_ABI, functionName: 'getInvoice', args: [id] }),
  }))

  const results: Array<{ success: boolean; returnData: `0x${string}` }> = []
  for (let i = 0; i < calls.length; i += INVOICES_PER_CALL) {
    results.push(...await client.readContract({
      address: MULTICALL3,
      abi: MULTICALL3_ABI,
      functionName: 'aggregate3',
      args: [calls.slice(i, i + INVOICES_PER_CALL)],
    }))
  }

  const out: InvoiceData[] = []
  for (let i = 0; i < results.length; i++) {
    const r = results[i]
    const id = ids[i]
    if (!r.success) { console.error(`[ARCone] getInvoice(${id}) failed in multicall — skipping`); continue }
    try {
      const raw = decodeFunctionResult({ abi: ARCONE_INVOICE_ABI, functionName: 'getInvoice', data: r.returnData }) as {
        id: bigint; payee: string; payer: string; amount: bigint
        memo: string; dueDate: bigint; status: number; paidAt: bigint
      }
      if (!raw.payee) { console.error(`[ARCone] getInvoice(${id}) returned no payee — skipping`); continue }
      out.push({ id: raw.id, payee: raw.payee, payer: raw.payer, amount: raw.amount, memo: raw.memo, dueDate: raw.dueDate, status: raw.status as 0 | 1 | 2, paidAt: raw.paidAt })
    } catch (e) { console.error(`[ARCone] getInvoice(${id}) decode failed`, e) }
  }
  return out
}

// ---- Single-item read (for prepend / refreshOne) ----
async function fetchInvoiceData(chainId: number, contract: string, id: bigint): Promise<InvoiceData> {
  const client = makeClient(chainId)
  const r = await client.readContract({
    address: contract as `0x${string}`, abi: ARCONE_INVOICE_ABI, functionName: 'getInvoice', args: [id],
  }) as { id: bigint; payee: string; payer: string; amount: bigint; memo: string; dueDate: bigint; status: number; paidAt: bigint }
  return { id: r.id, payee: r.payee, payer: r.payer, amount: r.amount, memo: r.memo, dueDate: r.dueDate, status: r.status as 0 | 1 | 2, paidAt: r.paidAt }
}

// ---- Async runner ----
function useAsyncRunner() {
  const [trigger, setTrigger] = useState(0)
  const taskRef = useRef<(() => Promise<void>) | null>(null)
  const run = useCallback((task: () => Promise<void>) => {
    taskRef.current = task
    setTrigger(t => t + 1)
  }, [])
  return { trigger, taskRef, run }
}

export type InvoiceListStatus = 'idle' | 'loading' | 'done' | 'error'
export interface InvoiceItem { id: bigint; data: InvoiceData }

export const isSameAddress = (a: string, b: string | undefined) => a.toLowerCase() === b?.toLowerCase()

/** Loads every invoice this wallet issued, was billed on, or paid. */
async function loadInvoices(
  chainId: number,
  wallet: string,
  setItems: (v: InvoiceItem[]) => void,
  setStatus: (v: InvoiceListStatus) => void,
  setError: (v: string | null) => void,
  setIsCapped: (v: boolean) => void,
) {
  setStatus('loading')
  setError(null)
  setIsCapped(false)
  const cfg = getChainConfig(chainId)

  // Step 1: get invoice IDs
  let ids: bigint[]
  try {
    const result = await fetchInvoiceIds(chainId, cfg.invoice)
    ids = result.ids
    setIsCapped(result.capped)
  } catch (e) {
    console.error('[ARCone] invoiceCount read failed', e)
    setError('Could not load invoice list from chain')
    setStatus('error')
    return
  }

  if (ids.length === 0) { setItems([]); setStatus('done'); return }

  // Step 2: multicall3 batch read
  let datas: InvoiceData[]
  try {
    datas = await fetchAllInvoiceData(chainId, cfg.invoice, ids)
  } catch (e) {
    console.error('[ARCone] Multicall3 batch read failed', e)
    setError('Could not read invoice data from chain (multicall3)')
    setStatus('error')
    return
  }

  try {
    const mine = datas
      .filter(d => {
        if (!d.payee) { console.error('[ARCone] invoice row missing payee — skipping'); return false }
        return isSameAddress(d.payee, wallet) || isSameAddress(d.payer, wallet)
      })
      .map(d => ({ id: d.id, data: d }))
      .sort((a, b) => (a.id > b.id ? -1 : 1))
    setItems(mine)
    setStatus('done')
  } catch (e) {
    console.error('[ARCone] invoice list processing failed', e)
    setError('Failed to process invoice list')
    setStatus('error')
  }
}

export function useInvoiceList(chainId: number, wallet: string | undefined) {
  const [items, setItems] = useState<InvoiceItem[]>([])
  const [status, setStatus] = useState<InvoiceListStatus>('idle')
  const [errorMsg, setError] = useState<string | null>(null)
  const [isCapped, setIsCapped] = useState(false)
  const { trigger, taskRef, run } = useAsyncRunner()

  const loadKey = `${chainId}:${wallet ?? ''}`
  const prevKeyRef = useRef('')

  // Reads finish out of order. One started for another chain or wallet must not
  // write into this list: ids repeat across chains, so it would look legitimate.
  const isCurrent = useCallback(() => prevKeyRef.current === loadKey, [loadKey])
  const load = useCallback((w: string) => {
    const guard = <T,>(set: (v: T) => void) => (v: T) => { if (isCurrent()) set(v) }
    return loadInvoices(chainId, w, guard(setItems), guard(setStatus), guard(setError), guard(setIsCapped))
  }, [chainId, isCurrent])

  if (prevKeyRef.current !== loadKey) {
    prevKeyRef.current = loadKey
    if (!wallet) {
      run(() => Promise.resolve().then(() => { setItems([]); setStatus('idle'); setError(null); setIsCapped(false) }))
    } else {
      const w = wallet
      run(() => { setItems([]); return load(w) })
    }
  }

  useEffect(() => {
    const task = taskRef.current
    if (task) { taskRef.current = null; void task() }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trigger])

  const refresh = useCallback(() => {
    if (!wallet) return
    const w = wallet
    run(() => load(w))
  }, [wallet, run, load])

  const refreshOne = useCallback(async (id: bigint) => {
    const cfg = getChainConfig(chainId)
    try {
      const d = await fetchInvoiceData(chainId, cfg.invoice, id)
      if (isCurrent()) setItems(prev => prev.map(item => item.id === id ? { id, data: d } : item))
    } catch (e) { console.error('[ARCone] refreshOne failed', e) }
  }, [chainId, isCurrent])

  const prepend = useCallback(async (id: bigint) => {
    const cfg = getChainConfig(chainId)
    try {
      const d = await fetchInvoiceData(chainId, cfg.invoice, id)
      if (isCurrent()) setItems(prev => prev.some(item => item.id === id) ? prev : [{ id, data: d }, ...prev])
    } catch (e) { console.error('[ARCone] prepend failed', e) }
  }, [chainId, isCurrent])

  return { items, status, errorMsg, isCapped, refresh, refreshOne, prepend }
}
