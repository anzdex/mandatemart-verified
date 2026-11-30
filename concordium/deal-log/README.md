# DealLog — audit-trail contract (Concordium testnet)

Rust smart contract (concordium-std 11.0) that records every completed
MandateMart Verified deal on Concordium testnet: buyer badge, seller badge,
amount, settlement asset, and the 32-byte hash of the settlement receipt.
Only the contract owner (the gateway's Concordium account) can record deals;
anyone can read the log. Events (`DealRecorded`) make each deal visible on
CCDExplorer.

## Build (needs cargo-concordium + wasm32v1-none target)

```bash
cargo concordium build -e --out deal_log.wasm.v1
cargo concordium test
```

## Deploy + init (needs funded testnet account in concordium-client)

```bash
concordium-client module deploy deal_log.wasm.v1 --sender <account>
concordium-client contract init <module-ref> --contract deal_log --sender <account>
```

## Interact

```bash
# Record a deal (owner only). params.json follows the RecordDealParams schema.
concordium-client contract update <instance> --entrypoint recordDeal \
  --parameter-json params.json --sender <account>
# Read back
concordium-client contract invoke <instance> --entrypoint dealCount
concordium-client contract invoke <instance> --entrypoint getDeal --parameter-json 0.json
```

## Design notes

- `receipt_hash` for the mandate leg is the HSK `MandateReceipt` tx hash
  (the EIP-3009 payment receipt); for the x402 Concordium leg it is the
  hash of the settled payment payload. Either way the on-chain Concordium
  record points at a verifiable settlement elsewhere.
- `buyer_badge` / `seller_badge` are the CIS-8004 token addresses of the two
  agents as registered in the Concordium Agent Registry.
- No CCD is held by this contract; it is a pure log.
