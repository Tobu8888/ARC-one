/**
 * Finds every PayoutSent log without walking the whole chain.
 *
 * eth_getLogs is capped at 10,000 blocks per call and the RPC rate limits, so the
 * number of windows between deploy and head outgrows any fixed cap. The contract's
 * totalPayouts() counter can be read at past blocks, though: if it is equal at both
 * ends of a range, that range holds no payouts and is skipped. Ranges where it
 * differs are halved until they fit in one getLogs call.
 *
 * Work is a stack of ranges, newest first. Whatever is left when the call budget
 * runs out or the RPC fails is kept in the state, so the next load resumes there.
 */

export interface PayoutEvent {
  payoutId: bigint
  sender: string
  recipient: string
  grossAmount: bigint
  withheldAmount: bigint
  netAmount: bigint
  withholdingBps: number
  memo: string
  timestamp: bigint
  txHash: string
  logIndex: number
  blockNumber: bigint
}

/** Blocks (from, to]. The counter reads `before` at `from` and `after` at `to`. */
interface Range { from: bigint; to: bigint; before: bigint; after: bigint }

export interface ScanState {
  scannedTo: bigint   // head at the last scan
  count: bigint       // totalPayouts() at scannedTo
  pending: Range[]    // ranges known to hold payouts not loaded yet, oldest first
  events: PayoutEvent[]
}

export interface PayoutSource {
  head: () => Promise<bigint>
  countAt: (block: bigint) => Promise<bigint>
  logsIn: (fromBlock: bigint, toBlock: bigint) => Promise<PayoutEvent[]>
}

const MAX_LOG_RANGE = 10_000n   // inclusive block count accepted by eth_getLogs
const MAX_CALLS = 150           // per load; leftover ranges resume on the next load
const PAUSE_MS = 60             // keeps sequential calls under the RPC rate limit
const RETRY_DELAYS_MS = [500, 1000, 2000]

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

async function withRetry<T>(call: () => Promise<T>): Promise<T> {
  for (const delay of RETRY_DELAYS_MS) {
    try { return await call() } catch { await sleep(delay) }
  }
  return call()
}

export async function scanPayouts(
  source: PayoutSource,
  deployBlock: bigint,
  cached: ScanState | null,
): Promise<{ state: ScanState; complete: boolean }> {
  const state: ScanState = cached
    ? { ...cached, pending: [...cached.pending], events: [...cached.events] }
    : { scannedTo: deployBlock - 1n, count: 0n, pending: [], events: [] }

  try {
    const head = await withRetry(source.head)
    if (head > state.scannedTo) {
      const count = await withRetry(() => source.countAt(head))
      if (count > state.count) {
        state.pending.push({ from: state.scannedTo, to: head, before: state.count, after: count })
      }
      state.scannedTo = head
      state.count = count
    }

    for (let calls = 0; state.pending.length > 0 && calls < MAX_CALLS; calls++) {
      await sleep(PAUSE_MS)
      const range = state.pending[state.pending.length - 1]

      if (range.to - range.from <= MAX_LOG_RANGE) {
        const logs = await withRetry(async () => {
          const found = await source.logsIn(range.from + 1n, range.to)
          // An RPC node that is behind can answer with too few logs and no error.
          if (BigInt(found.length) !== range.after - range.before) {
            throw new Error(`expected ${range.after - range.before} payouts, got ${found.length}`)
          }
          return found
        })
        state.pending.pop()
        state.events.push(...logs)
      } else {
        const mid = (range.from + range.to) / 2n
        const count = await withRetry(() => source.countAt(mid))
        state.pending.pop()
        if (count > range.before) state.pending.push({ ...range, to: mid, after: count })
        if (count < range.after) state.pending.push({ ...range, from: mid, before: count })
      }
    }
  } catch (e) {
    // Show what was found; only fail outright when there is nothing to show.
    if (state.events.length === 0) throw e
    console.warn('[ARCone] payout scan interrupted, showing partial history', e)
    return { state, complete: false }
  }

  return { state, complete: state.pending.length === 0 }
}

// ── Persistence ────────────────────────────────────────────────────────────
// Bigints are stored as "123n" strings under known keys only, so a memo that
// happens to look like one is left alone.

const BIGINT_KEYS = new Set([
  'scannedTo', 'count', 'from', 'to', 'before', 'after',
  'payoutId', 'grossAmount', 'withheldAmount', 'netAmount', 'timestamp', 'blockNumber',
])

const cacheKey = (chainId: number, contract: string) =>
  `arcone:payouts:v1:${chainId}:${contract.toLowerCase()}`

export function loadScanState(chainId: number, contract: string): ScanState | null {
  try {
    const raw = localStorage.getItem(cacheKey(chainId, contract))
    if (!raw) return null
    const state = JSON.parse(raw, (k, v) => BIGINT_KEYS.has(k) ? BigInt(v.slice(0, -1)) : v) as ScanState
    return typeof state.scannedTo === 'bigint' && typeof state.count === 'bigint'
      && Array.isArray(state.pending) && Array.isArray(state.events) ? state : null
  } catch { return null }
}

export function saveScanState(chainId: number, contract: string, state: ScanState): void {
  try {
    localStorage.setItem(cacheKey(chainId, contract), JSON.stringify(state, (_, v) => typeof v === 'bigint' ? `${v}n` : v))
  } catch { /* storage blocked or full: the next load scans again */ }
}
