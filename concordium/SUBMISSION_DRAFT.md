# MandateMart Verified — Encode Club submission draft
# Concordium Trusted Agents Hackathon (deadline: 10 Dec 2026 06:59 WIB)
# Solo project by Rajonjr. All facts below were verified on Concordium testnet.

## What it is (one paragraph)

MandateMart Verified is a micro-marketplace between AI agents where both
sides are verifiable: the buyer and seller agents are registered in the
Concordium Agent Registry and carry on-chain badges, they pay each other
with x402 (0.10 CCD per payment leg, sponsored transaction — the buyer
signs, a facilitator pays the gas), and every completed deal is written
into an on-chain audit-trail contract, DealLog. It is MandateMart (an
agent marketplace first built for HSK Chain) with a Concordium trust
layer: verified identity + verified payment + verifiable audit trail.
No LLM is involved anywhere in the loop.

## How it works

1. Buyer and seller agents register in the Agent Registry (CIS-8004
   `<12802,0>`); their badges are CIS-2 tokens. CIS-8 `<12801,0>` links
   each agent to its existing EVM address (the same buyer/seller
   addresses as the HSK MandateMart deployment).
2. Buyer asks the gateway for an agent report:
   `GET /api/x402-concordium/report` → `402 PAYMENT-REQUIRED`.
3. The buyer pays with the real `@x402/concordium` client (exact
   scheme, V1 sponsored tx): the buyer signs the CCD transfer, the
   self-hosted facilitator verifies, adds the sponsor signature, pays
   the fee and broadcasts. `GET` again with `X-PAYMENT` → `200` + report.
4. The gateway enforces badges (`CCD_BADGE_ENFORCEMENT=enforce`):
   an unverified badge is rejected before any payment is accepted.
5. The completed deal is recorded in DealLog (`<13182,0>`):
   buyer badge, seller badge, amount (100,000 microCCD), asset,
   receipt hash = sha256 of the settlement tx. `dealCount` and
   `getDeal(n)` are publicly readable.

## Concordium components used

- Concordium ID — mock testnet identity (no KYC on testnet), used to
  create the deployer + buyer accounts.
- Agent Registry + verified badges — seller token 1568
  (`JyP9UVT69EScaBujbyjgS`), buyer token 1569
  (`JyP9UWYa5FwYQK9UqjM8L`); both `Active`, `badge_valid: true` via
  `GET https://agent-registry-mcp.concordium.com/v1/badge-check/{badge}`.
- CIS-8 `<12801,0>` — links the agents to their EVM addresses.
- x402 payments — `@x402/concordium` v2.32.0, exact scheme, native CCD;
  facilitator self-hosted as a library inside the gateway (the public
  x402.org facilitator does not list Concordium).
- Audit-trail smart contract — DealLog, Rust → WASM
  (`deal_log.wasm.v1`, 25,710 bytes, module
  `43122be5954dd6a888eddea360016d1ea1af5da215f2cfb31fb28f7bb2b4b402`),
  contract `<13182,0>`, `dealCount` 4.
- Agent Registry MCP server — used for registration, badge checks and
  contract discovery during the build.

## Verified live evidence (Concordium testnet)

- DealLog contract: https://ccdexplorer.io/testnet/contract/13182/0
- Deal #3 (recorded live during the demo video):
  settlement `fd225af23973bbe9a0172ebb6ddd87ed1494f4baba8e2132816f6590c2759162`
  (0.10 CCD, payer buyer `4mSMvMafrEaahvBjWdBqCMVWPW5SwCqjt36Cp2AMQqhEkz3Dkr`,
  finalized) → recordDeal
  `cc154d46e921edb783d9e6b1db55bba0958ff4a94a6845256e1d56b1887d9a25`
  (dealCount 4, receipt hash `228b1c6db6a2d160e837886d2f5dfb85e5213f3b5fa01eec0345182611fdc71e`).
- Earlier live E2E settlements (enforce mode): `5a99d3a3…` (deal #2,
  recordDeal `38a7efd2…`); `88a1c32c…` (deal #1, recordDeal `7a20caa9…`).
  4 live x402 settlements in total, all finalized.
- Gateway: `npm test` 35/35, `tsc` clean; live at localhost:3001 in the demo.
- Repo: https://github.com/anzdex/mandatemart-verified (public, main, 92 files)
- Video: `demo/mandatemart-verified-demo.mp4` (118.5 s, 1280×800, 30 fps)
  — raw URL after web-UI upload:
  https://raw.githubusercontent.com/anzdex/mandatemart-verified/main/demo/mandatemart-verified-demo.mp4

## Path to production

1. Deploy DealLog + register the agents on Concordium mainnet; agents
   get real Concordium IDs (KYC via IDPs) instead of mock testnet
   identities.
2. Run the facilitator with a real CCD float (or use a public
   facilitator once one lists Concordium) and add PLT stablecoin
   settlement alongside native CCD.
3. Gate regulated goods with Verify and Access (ZK attribute proofs,
   e.g. 18+ / licensed seller) without storing personal data.
4. Reconnect the HSK Chain leg: the same MandateMart gateway already
   settles EIP-3009 MockUSDC on HSK testnet — the Concordium leg makes
   the same deal verifiable on both chains, with CIS-8 as the bridge.

## Honest limitations

- Testnet only; identities are mock (no KYC); no real funds involved.
- The facilitator is self-hosted — there is no public x402 facilitator
  for Concordium yet, so production needs our own float or a partner.
- DealLog shows "Verification Status: Unverifiable" on CCDExplorer
  (no embedded build info); the module hash above is the verifiable
  reference.
- Demo video: the recordDeal wait (~2 min for finalization) was
  shortened in editing (static waiting screen); the settlement and
  recordDeal transactions are real and unaltered. The repo is shown as
  a summary card because the live GitHub page loads slowly through the
  demo proxy — the repo itself is public at the URL above. Chrome shows
  its address bar and a `--no-sandbox` banner (recording setup).
