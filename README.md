# MandateMart Verified — Concordium Trusted Agents Hackathon (Encode Club)

> This workspace is a copy of MandateMart (HSK Chain, Track 2) extended with
> Concordium verification. The HSK mandate leg (EIP-712/EIP-3009, live on HSK
> testnet chain 133) is kept as-is; the Concordium leg is an honest addition.
> Original repo: https://github.com/anzdex/mandatemart

**Registration: DONE 30 Nov 2026 01:23 WIB (verified).** Encode Club account
Rajonjr via Google rajonjr092@gmail.com; programme page states "Programme has
started but you can still apply!" — late registration is allowed, so the
Checkpoint 1 (22 Nov) risk is officially gone. Solo project "MandateMart
Verified" created (description still empty). **Final submit deadline:
10 Dec 2026 06:59 WIB.**

## What is added (vs the HSK original)

1. **Agent Registry + badges** — buyer + seller agents registered in the
   Concordium Agent Registry (CIS-8004 NFT + Agent Card JSON). The gateway
   checks both badges before a deal; unverified agents cannot trade.
   EVM addresses linked via CIS-8 (personal-sign proof).
2. **x402 Concordium leg** — payment via `@x402/concordium` **v2.32.0**
   (exact scheme, **native CCD** settlement, self-hosted facilitator
   integrated in the gateway). Implemented + tested 30 Nov 2026
   (`gateway/src/x402concordium.ts`, `GET /api/x402-concordium/report`,
   11 new unit tests; `npm test` 31/31, `tsc` clean). Mock facilitator
   by default — real settlement waits for the wallet. **Why CCD, not
   PLT:** USDR/EURR/EURQ do exist on testnet (CCDExplorer), but there
   is no public PLT faucet — test PLT is issued manually by the issuer,
   so a fresh testnet account cannot obtain any; CCD (faucet 20.000)
   is the only permissionless asset. Full evidence + facilitator
   runbook: `concordium/x402-concordium.md`. The HSK mandate leg
   stays as the primary flow; the Concordium leg is documented honestly.
3. **Audit-trail contract** — `concordium/deal-log/` (Rust, concordium-std
   11.0): every completed deal is recorded on Concordium testnet (buyer
   badge, seller badge, amount, asset, receipt hash). Owner-only writes,
   public reads, `DealRecorded` events for CCDExplorer.
4. **Agent Cards** — `concordium/agent-cards/` (templates; final cards are
   generated with the registry MCP `build_agent_card` once the wallet exists).

## Workspace layout (new vs copied)

- `concordium/` — NEW: `deal-log/` (audit contract), `agent-cards/` (templates)
- `gateway/`, `contracts/`, `ui/` — copied from the HSK MandateMart
- `.env` — NOT copied; create fresh for Concordium keys (mode 0600, gitignored)

## Open items (blockers)

- **Wallet testnet** — needs parent's browser (Concordium Wallet for Web →
  testnet identity via "Concordium testnet IP" → faucet 20.000 CCD → export
  key to `.env`). No wallet yet.
- **`@x402/concordium` install** — DONE 30 Nov 2026 (v2.32.0, per explicit
  user approval 01:39 WIB "Ya, install + pakai @x402/concordium"). Leg
  implemented + tested with mock facilitator; live settlement waits for
  the wallet (seller address + sponsor key, see `concordium/x402-concordium.md`).

---

# MandateMart — a micro-market between agents on HSK Chain

Submission for the **HSK Chain Horizon Hackathon · Seoul**, Track 2:
**Agent Payments & A2A Settlement** (HSP: HashKey Settlement Platform).

MandateMart is a small market where one agent (the Seller) sells on-chain
address reports for HSK addresses — balance, transaction count, last 5
transactions — and another agent (the Buyer) pays for them with a signed
mandate instead of a plain transfer. Every step is verifiable on-chain.

## The flow

```
Seller Agent                          Mandate Gateway                         Buyer Agent
    │                                       │                                    │
    │  Agent Card (A2A)                       │                                    │
    │ ────────────────────────────────────────┼────────────────────────────────────│
    │  Cart Mandate (EIP-712, seller-signed)  │                                    │
    │ ───────────────────────────────────────>│  verify signature + policy         │
    │                                       │  (cap 0.50 mUSDC/tx, 5.00/day)       │
    │                                       │ ────────────────────────────────────>│
    │                                       │  Payment Mandate (EIP-3009, buyer-signed)
    │                                       │ <────────────────────────────────────│
    │                                       │  verify + execute transferWithAuthorization
    │                                       │  + recordReceipt on-chain              │
    │                                       │ ────────────────────────────────────>│
    │                                       │  report + receipt #N                   │
```

A buyer can also pay through the **x402** endpoint: `GET /api/x402/report`
without payment returns HTTP 402 with a `PAYMENT-REQUIRED` header; resending
with a signed EIP-3009 authorization in `X-PAYMENT` settles and returns the
report. The A2A JSON-RPC endpoint `POST /a2a/message/send` supports
`offer.request` (returns a signed cart mandate) and `report.deliver`.

## Components

| Component | Tech | Contents |
|---|---|---|
| `contracts/` | Foundry / Solidity 0.8.39 | `MockUSDC` (ERC-20, 6 decimals, EIP-3009 + EIP-2612), `MandateReceipt` (receipt ledger), `MandateEscrow` (hold/release/refund) |
| `gateway/` | Node 24 / TypeScript / viem | EIP-712 + EIP-3009 sign/verify, spending policy, HSP adapter, report builder, x402 + A2A HTTP server |
| `ui/` | Static HTML/JS | Catalog, buy form, x402 demo, mandate inspector, receipt ledger, explorer links |

## Honest limits — read this before judging

- **MockUSDC, not real USDC.** There is no canonical USDC on HSK testnet,
  so the demo deploys its own 6-decimal `MockUSDC`. HSK mainnet does have
  USDC.e (`0x054ed458…`), which implements EIP-3009 — the same code path
  works there by changing one address.
- **HSP runs in local mode.** The real HashKey Settlement Platform gateway
  is not self-serve: server credentials (`app_key`/`app_secret`,
  `HSP_API_BASE`) are issued only after emailing
  `hsp_hackathon@hashkey.com`, and the HSP docs site does not resolve.
  The gateway ships an env-gated HSP adapter (`gateway/src/hsp.ts`):
  with credentials it talks to the merchant gateway; without them it runs
  the identical mandate scheme locally and the UI labels it
  **"HSP mode: local (pending credentials)"**. We never claim real HSP
  usage we do not have.
- **No LLM anywhere.** The Seller's report is real RPC + Blockscout data;
  nothing is generated by a model.
- **Escrow is deployed but not wired to HTTP.** `MandateEscrow` is tested
  on-chain; `POST /api/escrow/fund` returns 501 (stretch goal, not enabled).
- **Testnet deployment is LIVE (27 Nov 2026, ~09:27 WIB).** Faucet
  sent 0.1 HSK to the deployer wallet
  (`0xcFe4f9aAE2B99E6F7e3299e0702c82781046510c`, tx
  `0x423fad400d9e7b0e64457c0258c80206d408fe63895075ba6bb476d942f58e35`);
  note the faucet button said "1 HSK" but only 0.1 HSK arrived on-chain.
  All on-chain verification below is from the real HSK testnet (chain 133)
  unless stated otherwise.

## Verified status (27 Nov 2026)

- **Contracts:** `forge test` — **17/17 pass** (permit, EIP-3009
  success/replay/expiry/wrong-signer, cancel, `receiveWithAuthorization`,
  receipt record/duplicate/non-owner, escrow fund/release/refund/
  only-payer/double-fund).
- **Gateway unit tests:** `npm test` — **5/5 pass** (cart + payment
  sign/verify roundtrips, tamper rejection, policy caps/allowlist/daily
  spend, HSP local/live modes).
- **End-to-end (anvil, chain 133):** `./e2e-anvil.sh` — **E2E OK**.
  Deploy + gateway + full buy + x402 settle, all against a local chain:
  - MockUSDC `0x5FbDB2315678afecb367f032d93F642f64180aa3`,
    MandateReceipt `0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512`,
    MandateEscrow `0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0`
  - Buy #1: payment tx
    `0x7b740343156529062a8839d76ac2a33e21718d44cad004cf16fe4e425b15c153`,
    receipt tx
    `0x632d8f2c3e2d5028e14fd49ca37601dfbcf236889ff74041b67839e4adcdd43c`,
    receipt #1, cart mandate
    `0x11b367defbf1a290dd07c1d0a3522a61ee37a33780e510677bcec8273e317536`
  - x402 settle: receipt #2, payment tx
    `0x2ab73b3c03e1bb1940060086a6992c132e299524da4e05a1c7f769a24ccf768f`
  - Buy #2: receipt #3 (still under the 5.00/day cap)

- **End-to-end LIVE on HSK testnet (27 Nov 2026, ~09:28 WIB):** deploy +
  gateway + full buy, all against `https://testnet.hsk.xyz` (chain 133).
  Explorer: `https://testnet-explorer.hskchain.net` (the
  `testnet-explorer.hsk.xyz` host from the faucet page does not resolve).
  - MockUSDC `0x07773FeD0c01eB2A77E6Ba61011c6a577DeeAb65` (deploy tx
    `0x0b1c76dd312a74c01f3a6d53a89d1770f4cdbe7581ba400665cd826d24917465`),
    MandateReceipt `0xec55a08379C24b8444C955b7705a0C2eFEd09Ef1` (deploy tx
    `0xc43de1b145cb73ebe08b9eaff5d5446263ddf38c0dc635653c07d24b93ff4bf5`),
    MandateEscrow `0xcf7CdC02015DE43Afd1AA628E05212f5b973703d` (deploy tx
    `0xe4d2508bbe8be406c74ff27094a7f68b2a24bbddfc2fb9ce01443e120c1130b2`),
    mint 1000 mUSDC to buyer (tx
    `0x0584713380ddfae9f9915ad7cf6da1b70fc01135b78ccdbb0b47804ee1e1366c`);
    all four receipts status 0x1, block 36279887. Deploy cost ~0.006 HSK.
  - Live buy #1: payment tx
    `0x08f182a1dc2c096deb216e2c5e510454387325e9399ac166de20209321102000`
    (block 36279917, status 0x1), receipt #1 tx
    `0x583acf26e79ba938ff5621cda2ea65cdc221476892e065ecdf10964bd5057182`
    (block 36279919, status 0x1), cart mandate
    `0x6c7c9e2ec0bfe87932d95d8c8ef7f24d0d060af72cb9a482318526f179aeafc1`;
    0.10 mUSDC paid, buyer balance verified on-chain afterwards:
    999,900,000 (999.9 mUSDC). Report data is real RPC data (deployer
    balance 0.09735 HSK, 6 txs at the time).
  - Live buy #2 (27 Nov 2026, ~12:02 WIB, during demo video take 1):
    payment tx
    `0xd3828cc3d617194fb1d0fa4e5bfdc645b277f6a0ff744b88e996b11c2a056b7d`
    (block 36284537, status 0x1), receipt #2 tx
    `0x89545e9228bf7722e826c08ebe1d9fcc24588bcedc1d7eaa5d9be226c40d880c`
    (block 36284538, status 0x1).
  - Live buy #3 (27 Nov 2026, ~12:05 WIB, during demo video take 2 —
    the one in `demo/mandatemart-demo.mp4`): payment tx
    `0x9733c33110e1a4be27756222f844b4daca60350ee7d01383cac7f4b4c41f7ad5`
    (block 36284630, status 0x1), receipt #3 tx
    `0x47aa5ce29ffbb744255172a926b9dfb5336bb2ff9372b687ff362b98dc4c4698`
    (block 36284632, status 0x1); 0.10 mUSDC paid, buyer balance
    999,700,000 afterwards (999.7 mUSDC), spent today 0.30 / 5.00 mUSDC.

## Quickstart

```bash
# 0. Wallets (throwaway, testnet-only) live in .env — never commit it.
#    See .env.example for the variable names.

# 1. Contracts
cd contracts
forge test
forge script script/Deploy.s.sol --rpc-url hsk_testnet --broadcast
#    needs DEPLOYER_PRIVATE_KEY and BUYER_ADDRESS in the environment.
#    Copy the printed addresses into ../deployments.json.

# 2. Gateway
cd ../gateway
npm install
npm run build
npm test
npm start            # PORT=3000 by default; serves the UI at /

# 3. Full local end-to-end (no testnet funds needed)
cd ..
./e2e-anvil.sh       # deploys to anvil, runs the gateway, buys 3 reports
```

## Configuration

`.env` (repo root, gitignored, mode 0600):

```
DEPLOYER_ADDRESS=0xcFe4f9aAE2B99E6F7e3299e0702c82781046510c
DEPLOYER_PRIVATE_KEY=<throwaway testnet key — never share>
BUYER_ADDRESS=0x8D96944c9EEB88857A8d66b59324127C83c10a3F
BUYER_PRIVATE_KEY=<throwaway testnet key — never share>
SELLER_ADDRESS=0xB1EB273021300e14834d7b3a210B8b3Fe8cfCa7B
SELLER_PRIVATE_KEY=<throwaway testnet key — never share>
RELAYER_PRIVATE_KEY=<same as DEPLOYER_PRIVATE_KEY>
# HSP (optional — without these the gateway runs in labelled local mode)
HSP_API_BASE=
HSP_APP_KEY=
HSP_APP_SECRET=
```

`deployments.json` (generated by the deploy script / e2e run):

```json
{ "MockUSDC": "0x…", "MandateReceipt": "0x…", "MandateEscrow": "0x…",
  "chainId": 133, "network": "hsk-testnet" }
```

## API

| Endpoint | Method | Notes |
|---|---|---|
| `/` | GET | Static UI |
| `/api/status` | GET | Chain, block, contracts, balances, HSP mode, daily spend |
| `/api/agent-card` | GET | Seller's A2A agent card |
| `/a2a/message/send` | POST | JSON-RPC: `offer.request`, `report.deliver` |
| `/api/buy` | POST | `{ "address": "0x…" }` — full mandate flow |
| `/api/x402/report?address=0x…` | GET | 402 without payment; settle with `X-PAYMENT` |
| `/api/receipts[/:id]` | GET | Receipts from `MandateReceipt` (on-chain) |
| `/api/mandate/:cartId` | GET | HSP-style mandate status |
| `/api/hsp/status` | GET | HSP adapter mode + credentials presence |
| `/api/policy` | GET | Caps and today's spend |
| `/api/escrow/fund` | POST | 501 — not enabled |

## Networks

- HSK testnet: chain 133, RPC `https://testnet.hsk.xyz`,
  explorer `https://testnet-explorer.hskchain.net`
- HSK mainnet: chain 177, RPC `https://mainnet.hsk.xyz`
- Faucet: `https://faucet.hsk.xyz` (requires browser + captcha)

## Security notes

- All three wallets are throwaway testnet-only keys. They hold no mainnet
  funds and are never reused elsewhere. Their private keys live only in
  `.env` (mode 0600, gitignored) and are never printed, logged, or
  committed.
- The faucet JS bundle contains a client-side HMAC secret; we do not use
  it and do not disclose it — forging faucet requests would circumvent the
  faucet's protection.
- Spending policy is enforced server-side before any signature is spent:
  0.50 mUSDC per transaction, 5.00 mUSDC per day, allowlisted service
  `address-report` only.

## License

MIT
