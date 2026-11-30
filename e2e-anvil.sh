#!/usr/bin/env bash
# MandateMart end-to-end test on local anvil (chain 133).
# Deploys contracts, starts the gateway, runs a full buy + x402 flow,
# then verifies receipts. Exits non-zero on any failure.
set -euo pipefail
export PATH="$HOME/.foundry/bin:$PATH"
ROOT="$HOME/workspace/dorahacks/hsk-chain/mandatemart"
cd "$ROOT"

ANVIL_KEY="0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" # anvil #0 (verified against anvil's own key listing)
BUYER_ADDR=$(grep '^BUYER_ADDRESS=' .env | cut -d= -f2)
SELLER_ADDR=$(grep '^SELLER_ADDRESS=' .env | cut -d= -f2)
DEPLOYER_ADDR=$(grep '^DEPLOYER_ADDRESS=' .env | cut -d= -f2)

echo "== starting anvil (chain 133) =="
anvil --chain-id 133 --port 8545 --silent > /tmp/anvil.log 2>&1 &
ANVIL_PID=$!
GW_PID=""
trap 'kill $ANVIL_PID 2>/dev/null; [ -n "$GW_PID" ] && kill $GW_PID 2>/dev/null; true' EXIT
# Poll until anvil answers (startup on shared CPU can be slow).
for i in $(seq 1 30); do
  if curl -s -m 2 -X POST http://127.0.0.1:8545 -H 'Content-Type: application/json' \
      -d '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}' | grep -q 0x85; then
    echo "anvil ready after ${i}s"
    break
  fi
  sleep 1
done

echo "== deploying contracts to anvil =="
cd contracts
DEPLOYER_PRIVATE_KEY="$ANVIL_KEY" BUYER_ADDRESS="$BUYER_ADDR" \
  forge script script/Deploy.s.sol --rpc-url http://127.0.0.1:8545 --broadcast --start-fresh 2>&1 | tail -8
cd ..

# Extract deployed addresses from the broadcast artifact (first match per contract).
USDC=$(python3 -c "
import json
d = json.load(open('contracts/broadcast/Deploy.s.sol/133/run-latest.json'))
print(next(t['contractAddress'] for t in d['transactions'] if t.get('contractName') == 'MockUSDC'))
")
RECEIPT=$(python3 -c "
import json
d = json.load(open('contracts/broadcast/Deploy.s.sol/133/run-latest.json'))
print(next(t['contractAddress'] for t in d['transactions'] if t.get('contractName') == 'MandateReceipt'))
")
ESCROW=$(python3 -c "
import json
d = json.load(open('contracts/broadcast/Deploy.s.sol/133/run-latest.json'))
print(next(t['contractAddress'] for t in d['transactions'] if t.get('contractName') == 'MandateEscrow'))
")
echo "MockUSDC=$USDC Receipt=$RECEIPT Escrow=$ESCROW"
cat > deployments.json <<EOF
{
  "MockUSDC": "$USDC",
  "MandateReceipt": "$RECEIPT",
  "MandateEscrow": "$ESCROW",
  "chainId": 133,
  "network": "anvil-local"
}
EOF

echo "== starting gateway (port 3001, anvil RPC) =="
cd gateway
HSK_RPC_URL=http://127.0.0.1:8545 HSK_CHAIN_ID=133 \
  HSK_EXPLORER_URL=http://127.0.0.1:8545 HSK_EXPLORER_API_URL=http://127.0.0.1:8545/api \
  RELAYER_PRIVATE_KEY="$ANVIL_KEY" PORT=3001 \
  node dist/index.js > /tmp/gateway.log 2>&1 &
GW_PID=$!
sleep 2

echo "== / (static UI) =="
curl -s -m 10 -o /tmp/ui.html -w "HTTP %{http_code}\n" http://127.0.0.1:3001/
grep -q "MandateMart" /tmp/ui.html && grep -q "app.js" /tmp/ui.html && echo "UI serves (title + app.js referenced)"

echo "== /api/status =="
curl -s -m 10 http://127.0.0.1:3001/api/status | python3 -c "import json,sys; d=json.load(sys.stdin); print('chain', d['chainId'], 'block', d['blockNumber'], 'hsp', d['hsp']['mode'], 'buyer mUSDC', d['balances']['buyerMusdc'])"

echo "== /api/buy (full mandate flow) =="
curl -s -m 30 -X POST http://127.0.0.1:3001/api/buy -H 'Content-Type: application/json' \
  -d "{\"address\":\"$DEPLOYER_ADDR\"}" -o /tmp/buy.json -w "HTTP %{http_code}\n"
python3 -c "
import json
d = json.load(open('/tmp/buy.json'))
assert d['receipt_id'] == '1', d
print('receipt_id', d['receipt_id'])
print('payment_tx', d['payment_tx_hash'])
print('receipt_tx', d['receipt_tx_hash'])
print('report balance', d['report']['balanceHsk'], 'txCount', d['report']['transactionCount'])
print('cart_id', d['cart_mandate_id'])
"

echo "== /api/receipts =="
curl -s -m 10 http://127.0.0.1:3001/api/receipts | python3 -c "import json,sys; d=json.load(sys.stdin); print('count', d['count']); assert d['count']=='1'; print('receipt[0] amount', d['receipts'][0]['amount'])"

echo "== /api/mandate/:cartId =="
CART_ID=$(python3 -c "import json; print(json.load(open('/tmp/buy.json'))['cart_mandate_id'])")
curl -s -m 10 "http://127.0.0.1:3001/api/mandate/$CART_ID" | python3 -c "import json,sys; d=json.load(sys.stdin); print('status', d['status']); assert d['status']=='delivered'"

echo "== A2A message/send offer.request =="
curl -s -m 10 -X POST http://127.0.0.1:3001/a2a/message/send -H 'Content-Type: application/json' \
  -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"offer.request\",\"params\":{\"buyer\":\"$BUYER_ADDR\",\"service\":\"address-report\"}}" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); print('cart price', d['result']['cart_mandate']['price']); assert d['result']['cart_mandate']['price']=='100000'"

echo "== x402: 402 without payment =="
curl -s -m 10 -o /tmp/x402-402.json -w "HTTP %{http_code}\n" "http://127.0.0.1:3001/api/x402/report?address=$DEPLOYER_ADDR"
python3 -c "import json; d=json.load(open('/tmp/x402-402.json')); print('error', d['error']); assert d['error']=='payment required'"

echo "== x402: signed resend with X-PAYMENT =="
node test/x402-client.mjs "$DEPLOYER_ADDR" "$USDC" "$SELLER_ADDR"

echo "== /api/receipts again (expect 2) =="
curl -s -m 10 http://127.0.0.1:3001/api/receipts | python3 -c "import json,sys; d=json.load(sys.stdin); print('count', d['count']); assert d['count']=='2'"

echo "== policy: second buy in same flow still under caps =="
curl -s -m 30 -X POST http://127.0.0.1:3001/api/buy -H 'Content-Type: application/json' \
  -d "{\"address\":\"$SELLER_ADDR\"}" -o /tmp/buy2.json -w "HTTP %{http_code}\n"
python3 -c "import json; d=json.load(open('/tmp/buy2.json')); print('receipt_id', d['receipt_id']); assert d['receipt_id']=='3'"

echo "E2E OK"
