import { useState } from 'react'
import { Download, Printer } from 'lucide-react'
import { monthOf, whtCsv, whtHtml, whtTotals } from '@/wht-export'
import type { PayoutEvent } from '@/payout-scan'

interface Props {
  chainId: number
  payer: string
  events: PayoutEvent[]        // the period being shown
  months: string[]             // newest first
  period: string               // 'YYYY-MM' or 'all'
  onPeriodChange: (period: string) => void
  complete: boolean            // false while some payouts may be missing
}

const monthLabel = (m: string) => {
  const [year, month] = m.split('-').map(Number)
  return new Date(year, month - 1).toLocaleDateString(undefined, { year: 'numeric', month: 'long' })
}

export function listMonths(events: PayoutEvent[]) {
  return [...new Set(events.map(monthOf))].sort().reverse()
}

export default function WhtExportBar({ chainId, payer, events, months, period, onPeriodChange, complete }: Props) {
  const [blocked, setBlocked] = useState(false)
  const total = whtTotals(chainId, events)

  const downloadCsv = () => {
    const url = URL.createObjectURL(new Blob([whtCsv(chainId, events)], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `ARCone-WHT-${chainId}-${period}.csv`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const print = () => {
    const w = window.open('', '_blank')
    setBlocked(!w)
    if (!w) return
    w.document.write(whtHtml(chainId, events, payer, period))
    w.document.close()
    w.focus()
    w.print()
  }

  const button = 'flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all hover:opacity-80 disabled:opacity-40'
  const buttonStyle = { background: 'var(--surface-muted)', color: 'var(--accent)', border: '1px solid var(--border)' }

  return (
    <div className="rounded-2xl p-4 space-y-3" style={{ background: 'var(--surface-strong)', border: '1px solid var(--border)' }}>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Period" value={period} onChange={e => onPeriodChange(e.target.value)}
          className="flex-1 min-w-36 px-3 py-2 rounded-xl text-xs font-semibold"
          style={{ background: '#0d1b2f', color: 'var(--ink)', border: '1px solid var(--border-strong)' }}>
          {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
          <option value="all">All time</option>
        </select>
        <button onClick={downloadCsv} disabled={!complete} className={button} style={buttonStyle}><Download className="size-3.5" />CSV</button>
        <button onClick={print} disabled={!complete} className={button} style={buttonStyle}><Printer className="size-3.5" />Print / PDF</button>
      </div>
      <p className="mono text-xs tabular-nums" style={{ color: 'var(--muted)' }}>
        {events.length} payout(s) · gross {total.gross} · withheld {total.withheld} · net {total.net} USDC
      </p>
      <p className="text-[11px]" style={{ color: 'var(--subtle)' }}>
        {!complete ? 'Export is off because some payouts are not loaded yet. Reload to continue.'
          : blocked ? 'Your browser blocked the print window. Allow pop-ups for this site and try again.'
          : 'Working paper, not a tax filing. Confirm the form and rate with your accountant.'}
      </p>
    </div>
  )
}
