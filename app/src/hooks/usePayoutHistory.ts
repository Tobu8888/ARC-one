/**
 * usePayoutHistory — loads PayoutSent history for a given chain.
 *
 * Testnet:  GET <explorerBase>/api/v2/addresses/<addr>/logs  (Blockscout, paginated)
 * Mainnet:  bisect on totalPayouts() at past blocks, then getLogs only where it
 *           changed. Progress is kept in localStorage. See payout-scan.ts.
 */

import { useState, useEffect, useRef } from 'react'
import { createPublicClient, http, parseAbiItem, decodeEventLog } from 'viem'
import { arcMainnetChain, arcTestnetChain, getChainConfig } from '@/chainConfig'
import { ARCONE_PAYOUTS_ABI } from '@/contracts/ArconePayouts'
import { scanPayouts, loadScanState, saveScanState, type PayoutEvent } from '@/payout-scan'

export type { PayoutEvent }

const PAYOUT_SENT_ABI = parseAbiItem(
  'event PayoutSent(uint256 indexed payoutId, address indexed sender, address indexed recipient, uint256 grossAmount, uint256 withheldAmount, uint256 netAmount, uint16 withholdingBps, string memo, uint256 timestamp)'
)

type Status = 'idle' | 'loading' | 'done' | 'error'

// ── ABI decoding helpers ───────────────────────────────────────────────────

function decodeUint256(b: Uint8Array, offset: number): bigint {
  let v = 0n
  for (let i = 0; i < 32; i++) v = (v << 8n) | BigInt(b[offset + i])
  return v
}

function decodeString(b: Uint8Array, tailOffset: number): string {
  const strOffset = Number(decodeUint256(b, tailOffset))
  const length = Number(decodeUint256(b, strOffset))
  return new TextDecoder().decode(b.slice(strOffset + 32, strOffset + 32 + length))
}

interface ExplorerLogItem {
  block_number: number
  transaction_hash: string
  index: number
  topics: string[]
  data: string
  block_timestamp: string
}

function decodeExplorerLog(item: ExplorerLogItem): PayoutEvent | null {
  try {
    const topics = item.topics as [`0x${string}`, ...`0x${string}`[]]
    const decoded = decodeEventLog({
      abi: [PAYOUT_SENT_ABI],
      topics,
      data: item.data as `0x${string}`,
      eventName: 'PayoutSent',
    })
    const a = decoded.args as {
      payoutId: bigint; sender: string; recipient: string
      grossAmount: bigint; withheldAmount: bigint; netAmount: bigint
      withholdingBps: number; memo: string; timestamp: bigint
    }
    return {
      payoutId: a.payoutId, sender: a.sender, recipient: a.recipient,
      grossAmount: a.grossAmount, withheldAmount: a.withheldAmount, netAmount: a.netAmount,
      withholdingBps: a.withholdingBps, memo: a.memo, timestamp: a.timestamp,
      txHash: item.transaction_hash, logIndex: item.index,
      blockNumber: BigInt(item.block_number),
    }
  } catch {
    try {
      const topics = item.topics
      const payoutId = BigInt(topics[1])
      const sender = '0x' + topics[2].slice(26)
      const recipient = '0x' + topics[3].slice(26)
      const b = new Uint8Array(
        (item.data.slice(2).match(/.{2}/g) ?? []).map(h => parseInt(h, 16))
      )
      return {
        payoutId, sender, recipient,
        grossAmount: decodeUint256(b, 0), withheldAmount: decodeUint256(b, 32), netAmount: decodeUint256(b, 64),
        withholdingBps: Number(decodeUint256(b, 96)), memo: decodeString(b, 128), timestamp: decodeUint256(b, 160),
        txHash: item.transaction_hash, logIndex: item.index, blockNumber: BigInt(item.block_number),
      }
    } catch { return null }
  }
}

// ── Explorer fetch (testnet only, paginated) ───────────────────────────────

async function fetchFromExplorer(explorerBase: string, address: string): Promise<PayoutEvent[]> {
  const results: PayoutEvent[] = []
  let url: string | null = `${explorerBase}/api/v2/addresses/${address}/logs`
  while (url) {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Explorer API ${res.status}`)
    const json = await res.json() as { items: ExplorerLogItem[]; next_page_params: Record<string, unknown> | null }
    for (const item of json.items) {
      const e = decodeExplorerLog(item)
      if (e) results.push(e)
    }
    if (json.next_page_params) {
      const params = new URLSearchParams(Object.entries(json.next_page_params).map(([k, v]) => [k, String(v)]))
      url = `${explorerBase}/api/v2/addresses/${address}/logs?${params}`
    } else { url = null }
  }
  return results
}

// ── RPC scan (mainnet) ─────────────────────────────────────────────────────

async function fetchFromRpc(
  chainId: number,
  address: `0x${string}`,
  deployBlock: bigint,
): Promise<{ events: PayoutEvent[]; complete: boolean }> {
  const chain = chainId === 5042 ? arcMainnetChain : arcTestnetChain
  // payout-scan does its own retries
  const client = createPublicClient({ chain, transport: http(getChainConfig(chainId).rpc, { retryCount: 0 }) })

  const { state, complete } = await scanPayouts({
    head: () => client.getBlockNumber({ cacheTime: 0 }),
    countAt: async blockNumber => await client.readContract({
      address, abi: ARCONE_PAYOUTS_ABI, functionName: 'totalPayouts', blockNumber,
    }) as bigint,
    logsIn: async (fromBlock, toBlock) => {
      const logs = await client.getLogs({ address, event: PAYOUT_SENT_ABI, strict: true, fromBlock, toBlock })
      return logs.map(log => ({
        ...log.args,
        txHash: log.transactionHash, logIndex: log.logIndex, blockNumber: log.blockNumber,
      }))
    },
  }, deployBlock, loadScanState(chainId, address))

  saveScanState(chainId, address, state)
  return { events: state.events, complete }
}

// ── Hook ───────────────────────────────────────────────────────────────────

export function usePayoutHistory(chainId: number, realtimeEvents: PayoutEvent[]) {
  const [events, setEvents] = useState<PayoutEvent[]>([])
  const [status, setStatus] = useState<Status>('idle')
  const [isFallback, setIsFallback] = useState(false)
  const [isCapped, setIsCapped] = useState(false)
  const loadedChainRef = useRef<number | null>(null)

  useEffect(() => {
    if (loadedChainRef.current === chainId) return
    loadedChainRef.current = chainId
    setEvents([])
    setStatus('loading')
    setIsFallback(false)
    setIsCapped(false)

    const cfg = getChainConfig(chainId)
    const address = cfg.payouts

    void (async () => {
      // Testnet: Blockscout explorer API (full history, no block scan)
      if (cfg.explorerSupportsLogs) {
        try {
          const hist = await fetchFromExplorer(cfg.explorerBase, address)
          if (loadedChainRef.current !== chainId) return
          hist.sort((a, b) => a.blockNumber !== b.blockNumber ? Number(b.blockNumber - a.blockNumber) : b.logIndex - a.logIndex)
          setEvents(hist)
          setStatus('done')
          return
        } catch (explorerErr) {
          console.warn('[ARCone] Explorer API failed, falling back to RPC getLogs', explorerErr)
        }
      }

      // Mainnet (or testnet explorer fallback)
      try {
        const { events: hist, complete } = await fetchFromRpc(chainId, address, cfg.payoutsDeployBlock)
        if (loadedChainRef.current !== chainId) return   // user switched network meanwhile
        setEvents(hist)
        setIsFallback(!cfg.explorerSupportsLogs)
        setIsCapped(!complete)
        setStatus('done')
      } catch (rpcErr) {
        if (loadedChainRef.current !== chainId) return
        console.error('[ARCone] RPC payout scan failed', rpcErr)
        setStatus('error')
      }
    })()
  }, [chainId])

  // Merge realtime + historical, de-dup by txHash:logIndex
  const merged: PayoutEvent[] = [...realtimeEvents]
  const seen = new Set(realtimeEvents.map(e => `${e.txHash}:${e.logIndex}`))
  for (const e of events) {
    const key = `${e.txHash}:${e.logIndex}`
    if (!seen.has(key)) { seen.add(key); merged.push(e) }
  }
  merged.sort((a, b) => a.blockNumber !== b.blockNumber ? Number(b.blockNumber - a.blockNumber) : b.logIndex - a.logIndex)

  return { events: merged, status, isFallback, isCapped }
}

// Kept for backward compat with any direct import
export { ARCONE_PAYOUTS_ABI }
