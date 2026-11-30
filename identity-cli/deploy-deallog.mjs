// Deploy + init + recordDeal DealLog di Concordium testnet via grpc-web.
// Jalur: @concordium/web-sdk (ConcordiumGRPCWebClient) — gRPC native diblokir proxy VM.
// Secrets dibaca dari ../.env (mode 0600), TIDAK PERNAH di-print.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
    AccountAddress,
    CcdAmount,
    ConcordiumGRPCWebClient,
    ContractAddress,
    ContractName,
    Energy,
    EntrypointName,
    ModuleReference,
    Parameter,
    ReceiveName,
    Transaction,
    TransactionExpiry,
    buildBasicAccountSigner,
} from '@concordium/web-sdk';

const DIR = path.resolve(process.env.HOME, 'workspace/concordium/mandatemart-verified');
const WORK = path.join(DIR, 'identity-cli');
const OUT = path.join(DIR, 'concordium', 'deal-log-deployment.json');

function loadEnv() {
    const env = {};
    for (const line of fs.readFileSync(path.join(DIR, '.env'), 'utf8').split('\n')) {
        const m = line.match(/^([A-Z_]+)=(.*)$/);
        if (m) env[m[1]] = m[2].trim();
    }
    return env;
}
const safeJson = (v) => JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x.toString() : x));
const log = (...a) => console.log('[deploy]', ...a);

// Deep-search a key anywhere inside a JSON-ish object.
function findKey(obj, key) {
    if (obj && typeof obj === 'object') {
        if (key in obj) return obj[key];
        for (const v of Object.values(obj)) {
            const r = findKey(v, key);
            if (r !== undefined) return r;
        }
    }
    return undefined;
}
// u64 = 8 bytes LE, [u8;32] = raw bytes, struct fields in declaration order.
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

function toArrayBuffer(buf) {
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

async function main() {
    const env = loadEnv();
    const sender = AccountAddress.fromBase58(env.CONCORDIUM_ACCOUNT_ADDRESS);
    const signer = buildBasicAccountSigner(env.CONCORDIUM_ACCOUNT_SIGNING_KEY);
    const client = new ConcordiumGRPCWebClient('https://grpc.testnet.concordium.com', 20000);

    const info = await client.getAccountInfo(sender);
    const balance = info.accountAmount?.microCcdAmount?.toString?.() ?? '?';
    log('account balance microCCD:', balance);

    const wasm = fs.readFileSync(path.join(DIR, 'concordium/deal-log/deal_log.wasm.v1'));
    log('wasm bytes:', wasm.length, 'sha256:', crypto.createHash('sha256').update(wasm).digest('hex'));

    async function submit(builder) {
        const { nonce } = await client.getNextAccountNonce(sender);
        const expiry = TransactionExpiry.fromDate(new Date(Date.now() + 10 * 60 * 1000));
        const signable = builder.addMetadata({ sender, nonce, expiry }).build();
        const finalized = await Transaction.signAndFinalize(signable, signer);
        const hash = await client.sendTransaction(finalized);
        const hashHex = hash.toString();
        log('tx submitted:', hashHex);
        const summary = await client.waitForTransactionFinalization(hash, 120000);
        const status = await client.getBlockItemStatus(hash);
        log('finalized in block:', summary.blockHash?.toString?.() ?? '?');
        return { hashHex, summary, status };
    }

    // ---- 1. Deploy module (skip if already deployed — resume) ----
    let prior = null;
    try { prior = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch { /* first run */ }
    let moduleRef = prior?.moduleRef ?? null;
    let deployHash = prior?.deployTxHash ?? null;
    if (!moduleRef) {
        const deploy = await submit(Transaction.deployModule({ source: new Uint8Array(wasm) }));
        const deploySummary = JSON.stringify(deploy.summary, (k, v) => (typeof v === 'bigint' ? v.toString() : v));
        fs.writeFileSync(path.join(WORK, 'deploy-module-summary.json'), deploySummary);
        moduleRef = findKey(deploy.summary, 'moduleDeployed')?.contents
            ?? findKey(deploy.summary, 'moduleRef')
            ?? null;
        log('moduleRef from outcome:', moduleRef);
        if (!moduleRef) {
            console.log('DEPLOY OUTCOME (inspect):', deploySummary.slice(0, 2000));
            throw new Error('moduleRef not found in deploy outcome');
        }
        deployHash = deploy.hashHex;
    } else {
        log('module already deployed, reusing moduleRef:', moduleRef);
    }

    // ---- 2. Init contract (skip if already initialized — resume) ----
    let initAddr = prior?.contractIndex !== undefined
        ? { index: prior.contractIndex, subindex: prior.contractSubindex ?? 0 }
        : null;
    let initHash = prior?.initTxHash ?? null;
    if (!initAddr) {
        const init = await submit(
            Transaction.initContract(
                {
                    amount: CcdAmount.zero(),
                    moduleRef: ModuleReference.fromHexString(moduleRef),
                    initName: ContractName.fromString('deal_log'),
                    param: Parameter.empty(),
                },
                Energy.create(20000),
            ),
        );
        const initSummary = JSON.stringify(init.summary, (k, v) => (typeof v === 'bigint' ? v.toString() : v));
        fs.writeFileSync(path.join(WORK, 'init-contract-summary.json'), initSummary);
        initAddr = findKey(init.summary, 'contractInitialized')?.contents?.address
            ?? findKey(init.summary, 'contractInitialized')?.address
            ?? findKey(init.summary, 'address');
        log('contract address from outcome:', safeJson(initAddr));
        if (!initAddr) {
            console.log('INIT OUTCOME (inspect):', initSummary.slice(0, 2000));
            throw new Error('contract address not found in init outcome');
        }
        initHash = init.hashHex;
    } else {
        log('contract already initialized, reusing address:', safeJson(initAddr));
    }
    const contractAddress = ContractAddress.create(BigInt(initAddr.index), BigInt(initAddr.subindex ?? 0));

    // ---- 3. recordDeal (deal contoh — badge placeholder, badge asli ditempel setelah registrasi) ----
    const receiptHash = crypto.createHash('sha256').update('mandatemart-verified:deal-0:example').digest('hex');
    const param = serRecordDeal({
        buyerBadge: '<12802,0>/0',
        sellerBadge: '<12802,0>/0',
        amountMicro: 100000,
        asset: 'CCD/testnet',
        receiptHashHex: receiptHash,
    });
    const update = await submit(
        Transaction.updateContract(
            {
                amount: CcdAmount.zero(),
                address: contractAddress,
                receiveName: ReceiveName.create(
                    ContractName.fromString('deal_log'),
                    EntrypointName.fromString('recordDeal'),
                ),
                message: Parameter.fromBuffer(toArrayBuffer(param)),
            },
            Energy.create(20000),
        ),
    );
    const updateSummary = JSON.stringify(update.summary, (k, v) => (typeof v === 'bigint' ? v.toString() : v));
    fs.writeFileSync(path.join(WORK, 'record-deal-summary.json'), updateSummary);
    log('recordDeal outcome:', updateSummary.slice(0, 600));

    // ---- 4. Read-back via invokeContract ----
    const countRes = await client.invokeContract({
        contract: contractAddress,
        method: ReceiveName.fromString('deal_log.dealCount'),
    });
    if (countRes.tag !== 'success') throw new Error('dealCount invoke failed: ' + JSON.stringify(countRes));
    const countBytes = Buffer.from(countRes.returnValue.buffer ?? countRes.returnValue);
    const dealCount = Number(countBytes.readBigUInt64LE(0));
    log('dealCount on-chain:', dealCount);

    const dealRes = await client.invokeContract({
        contract: contractAddress,
        method: ReceiveName.fromString('deal_log.getDeal'),
        parameter: Parameter.fromBuffer(toArrayBuffer(Buffer.alloc(8))), // u64 0
    });
    if (dealRes.tag !== 'success') throw new Error('getDeal invoke failed: ' + JSON.stringify(dealRes));
    const dealBytes = Buffer.from(dealRes.returnValue.buffer ?? dealRes.returnValue);
    log('getDeal(0) raw hex:', dealBytes.toString('hex').slice(0, 200));

    const result = {
        network: 'testnet',
        account: env.CONCORDIUM_ACCOUNT_ADDRESS,
        wasmSha256: crypto.createHash('sha256').update(wasm).digest('hex'),
        wasmBytes: wasm.length,
        moduleRef,
        deployTxHash: deployHash,
        contractIndex: Number(initAddr.index),
        contractSubindex: Number(initAddr.subindex ?? 0),
        initTxHash: initHash,
        recordDealTxHash: update.hashHex,
        recordDealReceiptHash: receiptHash,
        dealCount,
        explorer: {
            deployTx: `https://ccdexplorer.io/testnet/transaction/${deployHash}`,
            initTx: `https://ccdexplorer.io/testnet/transaction/${initHash}`,
            recordDealTx: `https://ccdexplorer.io/testnet/transaction/${update.hashHex}`,
            contract: `https://ccdexplorer.io/testnet/contract/${initAddr.index}/${initAddr.subindex ?? 0}`,
            module: `https://ccdexplorer.io/testnet/module/${moduleRef}`,
        },
    };
    fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
    log('saved:', OUT);
    console.log(JSON.stringify(result, null, 2));
}

main().catch((e) => {
    console.error('FAILED:', e);
    process.exit(1);
});
