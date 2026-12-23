# Structure for a permissioned asset token on Arc

A design note, written before any code exists, for extending ARCone from paying people
to paying holders of a tokenized asset. Everything described here is meant for Arc
testnet with a made-up asset. Nothing in it is an offering, and no contract described
here should carry the name of a real company or a real security.

## What already exists and what is new

ARCone today takes a gross amount of USDC, sends the net to a recipient, routes the
withholding to a treasury address, and emits a receipt event carrying gross, withheld,
net and memo. A dividend is the same transaction with a different label: an issuer pays
a holder, tax is withheld at source, and the filing trail is the event.

So the payment half is built and running on mainnet. What is missing is the half that
decides who is allowed to hold the thing being paid on.

| Piece | State |
| --- | --- |
| Identity registry — who may hold | new |
| Asset token with a transfer check | new |
| Issue and redeem desk | new |
| Distribution with withholding | exists (`ArconePayouts`), needs a holder list |
| Receipt export | exists (`tools/export-wht.js`), needs a second event shape |

## Why not copy the xStocks shape

xStocks tokens are issued by Backed Assets (JE) Limited and are structured as
certificates that track the price of a share. The holder does not own the share and has
no vote. The tokens transfer freely between any two wallets, and the compliance line is
drawn at distribution instead: the tokens are not offered to persons in the US, Canada,
the UK or Australia.

That shape puts the whole compliance burden on who you sell to, once, and then lets the
token run loose. The opposite shape is the one worth prototyping here, because it is the
one a bank or a licensed broker would need: the token itself refuses to move to a wallet
that has not been checked.

ERC-3643 is the published standard for that shape — an identity contract per holder, a
compliance contract the token consults before every transfer, and agent powers to
freeze or force a transfer when an order requires it. It is an open standard, so the
design can be read and reimplemented. Read the specification; do not copy an
implementation.

## The five pieces

**1. Identity registry.** A standalone contract mapping an address to a record: checked
or not, jurisdiction, and an expiry. An operator role writes it; anyone can read it.
Keeping it separate means the same registry can serve more than one asset, and that the
token contract holds no personal data beyond a flag.

**2. Asset token.** An ERC-20 whose transfer path asks the registry about both sides
before moving anything, and refuses when either side fails. It also needs, from the
start and not bolted on later: a freeze for a single holder, a forced transfer for a
lawful order, and a supply that only the desk can change. Decide early whether a frozen
holder can still receive, or only send — the answer changes the dividend logic.

**3. Issue and redeem desk.** The issuer is the only counterparty. A buyer sends USDC
and receives tokens at a price the issuer publishes; a seller returns tokens and
receives USDC. This is deliberately not a pool: a pool sets its own price, which makes
the venue a market and makes the price drift from whatever the asset is worth, and both
of those change what licence the operator needs.

**4. Distribution.** The issuer funds a distribution for a given record date. Each
holder's share is computed from the balance at that date, the withholding is taken at
the published rate, and the net is sent with a receipt event. This is the existing
payout engine with a holder list in front of it.

**5. Export.** The same CSV and HTML export already used for withholding receipts,
taught to read the distribution event as well as the payout event.

## Decisions to settle before writing code

- **Holder list at a record date.** Enumerating holders on-chain is expensive and grows
  without bound. The alternative is a snapshot computed off-chain and committed as a
  single hash, with each holder claiming against it. Pick one now; it reaches into
  pieces 2, 4 and 5.
- **Pull or push.** Sending to every holder costs the issuer gas per holder and fails
  on a long list. Letting holders claim costs them gas and leaves unclaimed money in the
  contract. ARCone pushes today, which suits a payroll of ten and not a register of ten
  thousand.
- **Who is operator and who is owner.** Writing the registry, freezing a holder, and
  moving the treasury address should not all sit on one key.
- **Decimals and rounding.** Withholding on a per-holder dividend rounds at six decimals
  of USDC. Decide where the dust goes before the first distribution, not after.
- **Where the price comes from.** The desk publishes it; the question is who signs it
  and how stale it may be.

## Build order

1. Registry plus its tests. Nothing else can be tested without it.
2. Token with the transfer check, freeze and forced transfer, against a fake registry.
3. Desk, with issue and redeem on testnet USDC.
4. Distribution reusing the payout path, on a list of five test holders.
5. Export, then a page that shows the whole cycle.

Steps 1 and 2 are a week of work and are enough to demonstrate the part that matters to
a licensed counterparty: a wallet that has not been checked cannot receive the asset.

## Boundaries

Arc's terms require compliance with the law that applies to the user and describe deny
lists that can stop a wallet from submitting transactions at the network level. They do
not grant permission for anything; a tokenized security is regulated wherever it is
offered, and in Thailand that sits with the SEC.

For this prototype: testnet only, invented asset names such as `DEMO-A`, no claim that
anything is backed by a real share, and no distribution of the tokens to anyone.
