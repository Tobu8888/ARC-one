# ARCone — Cross-border B2B Payout Platform

> Built with Arc Studio · Invoice · Payouts · Tax — on USDC · Built on Arc

---

## What This App Does

ARCone is a B2B payout platform for cross-border payments on Arc. It opens on mainnet and can
switch to testnet.
- Send USDC to contractors anywhere in the world, settled in <2 seconds
- Automatic 3% withholding tax split on every payout — withheld amount goes to treasury
- On-chain WHT receipt per transaction (a record, not a tax filing)
- Create invoices and share a payment link — client approves USDC, then pays
- See invoices issued by the wallet, and those it has to pay or has already paid
- Export withholding records by month or all time, as CSV or a printable page
- Non-custodial: keys never leave the user's device

---

## Deployed Contracts

The app reads these from `src/chainConfig.ts`. `DEPLOYMENTS.md` in the repo root has the
transactions and history.

| Contract | Arc mainnet (5042) | Arc testnet (5042002) |
|---|---|---|
| ArconePayouts | `0x0F225c0FfB0bD7c5C50732Ab9e9D9BD91Ca79ea4` | `0x038d0d457abb5a26cc95c4ea067df48dca5a36c4` |
| ArconeInvoice | `0x1D0c34B719E3EE10d1904a80b66F69033E440984` | `0x5bdfa49f0ba18891c78881541ec34eb3988b9fb1` |
| Owner and treasury | `0x865AcA7b2be3c3886d4c7bdDcf3Cd17dc1b2Db2A` | `0x660945a13eE097674fEF9AEd50dA3Fa2C930BD65` |

USDC on both chains: `0x3600000000000000000000000000000000000000` (6 decimals as an ERC-20,
18 as the gas token). Withholding rate: 300 bps (3%).

No longer used, testnet only:

| Contract | Address | Why |
|---|---|---|
| ArconeInvoice v2 | `0x486bce2f393f46e2b422fa851ef0c7b5b3b6a083` | overdue invoices could not be paid |
| ArconePayouts v1 | `0x31ccb0a6f30acb34a65b0e6df74c66be026ddf62` | owner = platform wallet, uncontrollable |
| ArconeInvoice v1 | `0xbb1fc6f76edbc094963608b9163e7418436dc22f` | owner = platform wallet, uncontrollable |
| THBTToken | `0x2c8b48321deb9ebaed13c03403ee3a183d6dd9ff` | swap demo, removed from the app |
| UsdcToThbtGateway | `0x44a80bdebe968139477bdc59a506d25cc69ad42a` | swap demo, removed from the app |

---

## Live Deployments

| Target | URL |
|---|---|
| GitHub Pages (main site) | https://tobu8888.github.io/ |
| Hugging Face (published by Arc Studio, older build as of 2026-12-29) | https://phulimphad-app-574d7c35-f816-4f63-8605-0c80b4e2ff0e.static.hf.space |
| Arc Community Post | https://community.arc.io (pending review as of 2026-10-09) |

---

## Tech Stack

- Frontend: React 18, Vite, TypeScript, Tailwind CSS v3
- Web3: wagmi v2, viem v2, ConnectKit
- Contracts: Solidity ^0.8.24, Foundry (forge build / forge test)
- Chains: Arc mainnet (5042) and Arc testnet (5042002), configured in `src/chainConfig.ts`
- Wallet: injected (MetaMask, WalletConnect via ConnectKit)
- Toasts: Sonner

---

## Key Files

| File | Purpose |
|---|---|
| `src/App.tsx` | Root router — landing / dashboard / invoice pay page |
| `src/components/LandingPage.tsx` | Hero landing page with CTA + stats |
| `src/components/ArconeDashboard.tsx` | Main dashboard — payouts, WHT receipts, invoices tabs |
| `src/components/SendPayoutModal.tsx` | New payout modal — approve USDC + call sendPayout() |
| `src/components/CreateInvoiceModal.tsx` | Create invoice modal |
| `src/components/InvoicePayPage.tsx` | Public pay page, `/?invoice=<id>&chain=<chainId>`; offers to switch network |
| `src/components/InvoiceRow.tsx` | One invoice in the "Issued by me" or "To pay" list |
| `src/hooks/useInvoiceList.ts` | Loads invoices the wallet issued, was billed on, or paid |
| `src/components/ArconeLockup.tsx` | Shared logo lockup component (SINGLE source for logo.png + arc_one.png) |
| `src/contracts/ArconePayouts.ts` | ABI for the ArconePayouts contract |
| `src/contracts/ArconeInvoice.ts` | ABI for the ArconeInvoice contract |
| `src/components/WhtExportBar.tsx` | Period picker and export buttons on the WHT tab |
| `src/wht-export.ts` | CSV and printable withholding records |
| `src/payout-scan.ts` | Finds payout events on mainnet without scanning every block |
| `src/chainConfig.ts` | Per-chain RPC, explorer and contract addresses (SINGLE source) |
| `src/config.ts` | wagmi config |
| `contracts/ArconePayouts.sol` | Payout + WHT split contract |
| `contracts/ArconeInvoice.sol` | Invoice creation + payment contract |

---

## Roadmap (not yet built)

- Batch payouts — pay multiple contractors in one transaction
- PromptPay QR for Thai fiat onramp

---

## To Run

```bash
bun install
bun run dev
```

Build contracts: `forge build`
Test contracts: `forge test`
