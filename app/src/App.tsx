import { useState } from 'react'
import ArconeDashboard from '@/components/ArconeDashboard'
import InvoicePayPage from '@/components/InvoicePayPage'
import LandingPage from '@/components/LandingPage'
import { ARCONE_CHAINS, DEFAULT_CHAIN_ID } from '@/chainConfig'

export default function App() {
  const path = window.location.pathname
  const search = window.location.search
  const params = new URLSearchParams(search)

  // ?invoice=<id>&chain=<chainId> — shareable query-string form (works on static hosts)
  // Links made before `chain` existed have none and keep opening on mainnet.
  const qsInvoice = params.get('invoice')
  if (qsInvoice && /^\d+$/.test(qsInvoice)) {
    const qsChain = params.get('chain')
    const chainId = qsChain === null ? DEFAULT_CHAIN_ID : Number(qsChain)
    // Never fall back to mainnet here: the same id there is a different invoice.
    if (!(chainId in ARCONE_CHAINS)) {
      return <p className="p-10 text-center text-sm">This invoice link has an unknown network. Ask the sender for a new link.</p>
    }
    return <InvoicePayPage invoiceId={qsInvoice} chainId={chainId} />
  }

  // /invoice/:id — legacy path form kept for in-app navigation
  const invoiceMatch = path.match(/^\/invoice\/(\d+)$/)
  if (invoiceMatch) {
    return <InvoicePayPage invoiceId={invoiceMatch[1]} chainId={DEFAULT_CHAIN_ID} />
  }

  // ?app=1 — shareable dashboard URL (works on static hosts)
  if (params.get('app') === '1') {
    return <Dashboard />
  }

  // /app — legacy path form kept for in-app navigation
  if (path === '/app') {
    return <Dashboard />
  }

  return <Root />
}

function Root() {
  const [entered, setEntered] = useState(false)
  const [chainId, setChainId] = useState(DEFAULT_CHAIN_ID)
  if (entered) return <ArconeDashboard initialChainId={chainId} onChainChange={setChainId} />
  return (
    <LandingPage
      chainId={chainId}
      onEnter={() => {
        window.history.pushState({}, '', '/?app=1')
        setEntered(true)
      }}
    />
  )
}

function Dashboard() {
  return <ArconeDashboard />
}
