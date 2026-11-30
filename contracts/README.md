# MandateMart contracts

Foundry project (Solidity 0.8.39) for the MandateMart micro-market.

## Contracts

- `src/MockUSDC.sol` — ERC-20, 6 decimals, public `mint` (testnet demo
  only). EIP-3009 `transferWithAuthorization` / `receiveWithAuthorization` /
  `cancelAuthorization` and EIP-2612 `permit`. EIP-712 domain
  "MandateMart USDC", version 1.
- `src/MandateReceipt.sol` — owner-only `recordReceipt` (unique
  `paymentMandateHash`), `getReceipt`, `receiptCount`. The relayer records
  one receipt per settled payment.
- `src/MandateEscrow.sol` — hold/release/refund escrow (stretch goal):
  only the payer may release or refund, refund only after the deadline,
  no double funding.

## Usage

```shell
forge build
forge test            # 17/17 pass
forge script script/Deploy.s.sol --rpc-url hsk_testnet --broadcast
#   needs DEPLOYER_PRIVATE_KEY and BUYER_ADDRESS in the environment
```

Deploy targets are configured in `foundry.toml`
(`hsk_testnet` chain 133, `hsk_mainnet` chain 177).
