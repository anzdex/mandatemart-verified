// Rekam deal NYATA di DealLog dengan badge asli hasil registrasi
// Terkait dengan settlement x402 live (settlement tx + deal index dari argv):
// receipt hash = sha256('mandatemart-verified:x402:<settlementTxHash>').
// Kontrak DealLog <13182,0>, amount = 0,10 CCD (100.000 microCCD) = harga leg.
// Pakai helper submitUpdate dari ccd.mjs (grpc-web). Secrets dari ../.env.
// Usage: node record-deal3.mjs <settlementTxHash64hex> [dealIndex=3]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
    ConcordiumGRPCWebClient,
    ContractAddress,
    Parameter,
    ReceiveName,
} from '@concordium/web-sdk';
import { loadCcdEnv, grpcClient, ccdSigner, safeJson, DIR, WORK } from './ccd.mjs';

const SETTLEMENT_TX = process.argv[2];
const DEAL_INDEX = Number(process.argv[3] || '3');
if (!SETTLEMENT_TX || !/^[0-9a-f]{64}$/i.test(SETTLEMENT_TX)) {
    console.error('usage: node record-deal3.mjs <settlementTxHash64hex> [dealIndex]');
    process.exit(2);
}
const CONTRACT_INDEX = 13182n;

function serString(s) {
    const b = Buffer.from(s, 'utf8');
    const len = Buffer.alloc(4);
    len.writeUInt32LE(b.length);
    return Buffer.concat([len, b]);
}
function serU64(n) {
    const b = Buffer.alloc(8);
    b.writeBigUInt64LE(BigInt(n));
    return b;
}
function serRecordDeal({ buyerBadge, sellerBadge, amountMicro, asset, receiptHashHex }) {
    return Buffer.concat([
        serString(buyerBadge),
        serString(sellerBadge),
        serU64(amountMicro),
        serString(asset),
        Buffer.from(receiptHashHex, 'hex'),
    ]);
}

async function main() {
    const env = loadCcdEnv();
    const reg = JSON.parse(fs.readFileSync(path.join(DIR, 'concordium/registration.json'), 'utf8'));
    const buyerBadge = reg.buyer.badge;
    const sellerBadge = reg.seller.badge;
    console.log('[deal] buyer badge:', buyerBadge);
    console.log('[deal] seller badge:', sellerBadge);

    const client = grpcClient();
    const { sender, signer } = ccdSigner();
    const receiptHash = crypto.createHash('sha256').update(`mandatemart-verified:x402:${SETTLEMENT_TX}`).digest('hex');
    const param = serRecordDeal({
        buyerBadge, sellerBadge, amountMicro: 100000, asset: 'CCD/testnet', receiptHashHex: receiptHash,
    });
    const { submitUpdate } = await import('./ccd.mjs');
    const { hashHex, summary } = await submitUpdate(client, { sender, signer }, CONTRACT_INDEX, 'deal_log.recordDeal', param.toString('hex'), 20000);
    console.log('[deal] recordDeal tx:', hashHex);
    console.log('[deal] summary:', safeJson(summary).slice(0, 400));

    // Read-back: dealCount + getDeal(DEAL_INDEX)
    const contractAddress = ContractAddress.create(CONTRACT_INDEX, 0n);
    const countRes = await client.invokeContract({
        contract: contractAddress,
        method: ReceiveName.fromString('deal_log.dealCount'),
    });
    if (countRes.tag !== 'success') throw new Error('dealCount invoke failed');
    const dealCount = Number(Buffer.from(countRes.returnValue.buffer ?? countRes.returnValue).readBigUInt64LE(0));
    console.log('[deal] dealCount on-chain:', dealCount);
    // getDeal(DEAL_INDEX): parameter u64
    const one = Buffer.alloc(8); one.writeBigUInt64LE(BigInt(DEAL_INDEX));
    const dealRes = await client.invokeContract({
        contract: contractAddress,
        method: ReceiveName.fromString('deal_log.getDeal'),
        parameter: Parameter.fromBuffer(one),
    });
    if (dealRes.tag !== 'success') throw new Error('getDeal invoke failed');
    const raw = Buffer.from(dealRes.returnValue.buffer ?? dealRes.returnValue);
    console.log('[deal] getDeal raw hex:', raw.toString('hex').slice(0, 300));

    const result = {
        network: 'testnet',
        dealIndex: DEAL_INDEX,
        contractIndex: 13182,
        contractSubindex: 0,
        buyerBadge, sellerBadge,
        amountMicroCcd: 100000,
        asset: 'CCD/testnet',
        settlementTxHash: SETTLEMENT_TX,
        receiptHash,
        recordDealTxHash: hashHex,
        dealCount,
        explorer: {
            recordDealTx: `https://ccdexplorer.io/testnet/transaction/${hashHex}`,
            contract: 'https://ccdexplorer.io/testnet/contract/13182/0',
            settlementTx: `https://ccdexplorer.io/testnet/transaction/${SETTLEMENT_TX}`,
        },
    };
    fs.writeFileSync(path.join(DIR, `concordium/deal-log-deal${DEAL_INDEX}.json`), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result, null, 2));
}
main().catch((e) => { console.error('FAILED:', e); process.exit(1); });
