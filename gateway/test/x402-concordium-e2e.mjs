// E2E live x402 Concordium leg (bukan node:test — dijalankan manual):
//   1. GET /api/x402-concordium/report tanpa bayar -> 402 + PAYMENT-REQUIRED
//   2. Client sungguhan (@x402/concordium/exact/client) membangun sponsored
//      transfer CCD (buyer menandatangani, facilitator mensponsori gas)
//   3. GET ulang dengan X-PAYMENT -> 200 + report + tx settlement
//   4. Verifikasi tx settlement on-chain (grpc-web) + CCDExplorer.
// Gateway harus sudah jalan mode live di $GATEWAY_URL (default :3001).
// Kunci buyer dibaca dari ../identity-cli/buyer-account.json (mode 0600).
import fs from 'node:fs';
import path from 'node:path';
import { ExactConcordiumScheme } from '@x402/concordium/exact/client';
import { AccountAddress, buildBasicAccountSigner, ConcordiumGRPCWebClient, TransactionHash } from '@concordium/web-sdk';

const GATEWAY = process.env.GATEWAY_URL || 'http://localhost:3001';
const REPORT_ADDRESS = process.argv[2] || '0x8D96944c9EEB88857A8d66b59324127C83c10a3F';
const buyerFile = path.resolve(process.env.HOME, 'workspace/concordium/mandatemart-verified/identity-cli/buyer-account.json');
const buyer = JSON.parse(fs.readFileSync(buyerFile, 'utf8'));

const log = (...a) => console.log('[e2e-ccd]', ...a);

const first = await fetch(`${GATEWAY}/api/x402-concordium/report?address=${REPORT_ADDRESS}`);
log('step 1 status (expect 402):', first.status);
if (first.status !== 402) throw new Error(`expected 402, got ${first.status}: ${await first.text()}`);
const requiredB64 = first.headers.get('PAYMENT-REQUIRED');
const required = JSON.parse(Buffer.from(requiredB64, 'base64').toString('utf8'));
log('requirements:', JSON.stringify(required.accepts?.[0] ?? required).slice(0, 400));
const requirements = required.accepts?.[0] ?? required;

const scheme = new ExactConcordiumScheme({
    accountAddress: AccountAddress.fromBase58(buyer.accountAddress),
    signer: buildBasicAccountSigner(buyer.signingKey),
});
const { payload } = await scheme.createPaymentPayload(2, requirements);
log('step 2 payload built, signedTransaction bytes:', payload?.signedTransaction?.length ?? payload?.payload?.signedTransaction?.length ?? '?');

const paymentPayload = { x402Version: 2, accepted: requirements, payload };
const second = await fetch(`${GATEWAY}/api/x402-concordium/report?address=${REPORT_ADDRESS}`, {
    headers: { 'X-PAYMENT': Buffer.from(JSON.stringify(paymentPayload)).toString('base64') },
});
const body = await second.json();
log('step 3 status (expect 200):', second.status);
if (second.status !== 200) throw new Error(`settle failed ${second.status}: ${JSON.stringify(body).slice(0, 500)}`);
log('settlement:', JSON.stringify(body).slice(0, 600));

const txHash = body.settlement?.txHash ?? body.txHash ?? body.payment?.txHash ?? null;
if (!txHash) {
    console.log('FULL BODY:', JSON.stringify(body, null, 2).slice(0, 1500));
    throw new Error('no settlement tx hash in response');
}
// Verifikasi on-chain
const client = new ConcordiumGRPCWebClient('https://grpc.testnet.concordium.com', 20000);
const status = await client.getBlockItemStatus(TransactionHash.fromHexString(txHash.replace(/^0x/, '')));
log('step 4 on-chain status:', status.status, '| tx type:', status.outcome?.summary?.transactionType);
console.log(JSON.stringify({
    gateway: GATEWAY,
    reportAddress: REPORT_ADDRESS,
    buyer: buyer.accountAddress,
    settlementTxHash: txHash,
    onChainStatus: status.status,
    explorerTx: `https://ccdexplorer.io/testnet/transaction/${txHash.replace(/^0x/, '')}`,
    reportBalanceHsk: body.report?.balanceHsk ?? body.report?.balance ?? null,
}, null, 2));
