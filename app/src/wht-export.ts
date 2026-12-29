/**
 * Turns payout events into a CSV or a printable page for whoever does the filing.
 *
 * Which form and rate apply depends on who was paid, and the chain does not know
 * that. So this lists what happened, names no tax form, and leaves blank columns
 * for what only the payer can fill in: payee name, tax ID and the THB rate.
 */
import { formatUnitsFixed, usdcDecimalsFor } from '@/onchain-money'
import { buildTxExplorer, getChainConfig } from '@/chainConfig'
import type { PayoutEvent } from '@/payout-scan'

const pad = (n: number) => String(n).padStart(2, '0')
const toDate = (e: PayoutEvent) => new Date(Number(e.timestamp) * 1000)

/** Months and dates follow the viewer's clock, like the rest of the dashboard. */
export const monthOf = (e: PayoutEvent) => `${toDate(e).getFullYear()}-${pad(toDate(e).getMonth() + 1)}`
const dayOf = (e: PayoutEvent) => `${monthOf(e)}-${pad(toDate(e).getDate())}`

export const receiptIdOf = (e: PayoutEvent) => `WHT-${e.txHash.slice(2, 10).toUpperCase()}`

/** All six USDC decimals: a rounded amount would not match the transaction. */
const exact = (chainId: number, v: bigint) => {
  const decimals = usdcDecimalsFor(chainId)
  return formatUnitsFixed(v, decimals, decimals)
}

export function whtTotals(chainId: number, events: PayoutEvent[]) {
  const sum = (pick: (e: PayoutEvent) => bigint) => exact(chainId, events.reduce((s, e) => s + pick(e), 0n))
  return { gross: sum(e => e.grossAmount), withheld: sum(e => e.withheldAmount), net: sum(e => e.netAmount) }
}

const oldestFirst = (events: PayoutEvent[]) => [...events].reverse()

// ── CSV ────────────────────────────────────────────────────────────────────

const COLUMNS = [
  'date', 'time_utc', 'receipt', 'network', 'payer', 'payee', 'payee_name', 'payee_tax_id',
  'gross_usdc', 'rate_percent', 'withheld_usdc', 'net_usdc', 'thb_per_usdc', 'memo', 'tx', 'explorer',
]

function csvCell(v: string): string {
  // A memo starting with one of these would run as a formula in Excel or Sheets.
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export function whtCsv(chainId: number, events: PayoutEvent[]): string {
  const rows = oldestFirst(events).map(e => [
    dayOf(e), toDate(e).toISOString(), receiptIdOf(e), getChainConfig(chainId).name, e.sender, e.recipient, '', '',
    exact(chainId, e.grossAmount), String(e.withholdingBps / 100), exact(chainId, e.withheldAmount),
    exact(chainId, e.netAmount), '', e.memo, e.txHash, buildTxExplorer(chainId, e.txHash),
  ])
  // The BOM makes Excel read Thai text as UTF-8.
  return '\uFEFF' + [COLUMNS, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

// ── Printable page (browsers save it as PDF) ───────────────────────────────

const esc = (v: string) => v.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)

export function whtHtml(chainId: number, events: PayoutEvent[], payer: string, period: string): string {
  const cfg = getChainConfig(chainId)
  const total = whtTotals(chainId, events)
  const rows = oldestFirst(events).map(e => `
    <tbody>
      <tr>
        <td>${dayOf(e)}</td><td class="mono">${receiptIdOf(e)}</td><td class="blank"></td><td class="blank"></td>
        <td class="num">${exact(chainId, e.grossAmount)}</td><td class="num">${e.withholdingBps / 100}%</td>
        <td class="num">${exact(chainId, e.withheldAmount)}</td><td class="num">${exact(chainId, e.netAmount)}</td><td class="blank"></td>
      </tr>
      <tr class="detail"><td colspan="9">
        ${esc(e.memo)}<br><span class="mono">Payee ${esc(e.recipient)}<br>Tx ${esc(e.txHash)}</span>
      </td></tr>
    </tbody>`).join('')

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>ARCone-WHT-${esc(period)}</title><style>
  @page { size: A4 landscape; margin: 12mm }
  body { font: 12px/1.45 system-ui, sans-serif; color: #111; margin: 24px }
  h1 { font-size: 18px; margin: 0 }
  .notice { margin: 4px 0 12px; font-weight: 600 }
  .meta { color: #444; margin-bottom: 14px }
  table { border-collapse: collapse; width: 100% }
  th, td { padding: 5px 7px; text-align: left; vertical-align: top }
  th { border-bottom: 2px solid #111 }
  tbody { break-inside: avoid; border-bottom: 1px solid #ccc }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap }
  .mono { font-family: ui-monospace, monospace; font-size: 11px }
  .blank { min-width: 90px; border: 1px dotted #999 }
  .detail td { padding-top: 0; color: #444; overflow-wrap: anywhere }
  .total td { font-weight: 700; border-top: 2px solid #111 }
  @media print { body { margin: 0 } }
</style></head><body>
  <h1>Withholding record</h1>
  <p class="notice">Working paper, not a tax filing. Confirm the form and rate with your accountant.</p>
  <div class="meta">
    Period ${esc(period)} (${esc(Intl.DateTimeFormat().resolvedOptions().timeZone)}) · ${events.length} payout(s) · ${esc(cfg.name)}${cfg.isTestnet ? ' — test data' : ''}<br>
    Payer <span class="mono">${esc(payer)}</span> · Contract <span class="mono">${cfg.payouts}</span>
  </div>
  <table>
    <thead><tr>
      <th>Date</th><th>Record</th><th>Payee name</th><th>Payee tax ID</th><th class="num">Gross USDC</th><th class="num">Rate</th>
      <th class="num">Withheld USDC</th><th class="num">Net USDC</th><th>THB per USDC</th>
    </tr></thead>${rows}
    <tbody><tr class="total">
      <td colspan="4">Total</td><td class="num">${total.gross}</td><td></td><td class="num">${total.withheld}</td><td class="num">${total.net}</td><td></td>
    </tr></tbody>
  </table>
</body></html>`
}
