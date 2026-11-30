// Shared helpers: Concordium testnet via grpc-web + MCP Agent Registry.
// Secrets dibaca dari ../.env (Concordium) dan HSK .env (EVM, read-only).
// TIDAK PERNAH print private key / mnemonic / seed.
import fs from 'node:fs';
import path from 'node:path';
import {
    AccountAddress,
    CcdAmount,
    ConcordiumGRPCWebClient,
    ContractAddress,
    ContractName,
    Energy,
    EntrypointName,
    Parameter,
    ReceiveName,
    Transaction,
    TransactionExpiry,
    buildBasicAccountSigner,
} from '@concordium/web-sdk';

export const DIR = path.resolve(process.env.HOME, 'workspace/concordium/mandatemart-verified');
export const WORK = path.join(DIR, 'identity-cli');
export const OWNER = '3gT8k6wHtpHUn6bE3bh7LTSecTLUvn456Fg9kv7xkT7F3mzELP';
export const MCP_URL = 'https://agent-registry-mcp.concordium.com/mcp';
export const REST_BASE = 'https://agent-registry-mcp.concordium.com';

export function loadEnvFile(p) {
    const env = {};
    for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
        const m = line.match(/^([A-Z_]+)=(.*)$/);
        if (m) env[m[1]] = m[2].trim();
    }
    return env;
}
export function loadCcdEnv() {
    return loadEnvFile(path.join(DIR, '.env'));
}
export function loadHskEnv() {
    return loadEnvFile(path.join(process.env.HOME, 'workspace/dorahacks/hsk-chain/mandatemart/.env'));
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const safeJson = (v) => JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x.toString() : x));

export function grpcClient() {
    return new ConcordiumGRPCWebClient('https://grpc.testnet.concordium.com', 20000);
}
export function ccdSigner() {
    const env = loadCcdEnv();
    return {
        sender: AccountAddress.fromBase58(env.CONCORDIUM_ACCOUNT_ADDRESS),
        signer: buildBasicAccountSigner(env.CONCORDIUM_ACCOUNT_SIGNING_KEY),
    };
}

/** Call one MCP tool (tools/call). Returns parsed `text` JSON if present. */
export async function mcpCall(name, args, id = 1) {
    const res = await fetch(MCP_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }),
    });
    const body = await res.text();
    let parsed;
    try {
        parsed = JSON.parse(body);
    } catch {
        throw new Error(`MCP ${name}: non-JSON response HTTP ${res.status}: ${body.slice(0, 300)}`);
    }
    if (parsed.error) throw new Error(`MCP ${name}: ${JSON.stringify(parsed.error).slice(0, 500)}`);
    const content = parsed.result?.content ?? [];
    const text = content.map((c) => c.text ?? '').join('');
    let data = text;
    try {
        data = JSON.parse(text);
    } catch { /* keep raw text */ }
    return { raw: parsed, data, isError: parsed.result?.isError ?? false };
}

/** Submit a contract update (parameter = hex from an MCP build_* payload). */
export async function submitUpdate(client, { sender, signer }, contractIndex, receiveName, paramHex, maxEnergy = 50000) {
    const { nonce } = await client.getNextAccountNonce(sender);
    const expiry = TransactionExpiry.fromDate(new Date(Date.now() + 10 * 60 * 1000));
    const [contractName, entrypoint] = receiveName.split('.');
    const tx = Transaction.updateContract(
        {
            amount: CcdAmount.zero(),
            address: ContractAddress.create(contractIndex, 0),
            receiveName: ReceiveName.create(
                ContractName.fromString(contractName),
                EntrypointName.fromString(entrypoint),
            ),
            // PENTING: Parameter.fromHexString('0x…') diam-diam menghasilkan
            // parameter KOSONG (buffer len 0) -> kontrak reject ParseParams.
            // Selalu kirim hex TANPA prefix 0x.
            message: Parameter.fromHexString(paramHex.startsWith('0x') ? paramHex.slice(2) : paramHex),
        },
        Energy.create(maxEnergy),
    );
    const signable = tx.addMetadata({ sender, nonce, expiry }).build();
    const finalized = await Transaction.signAndFinalize(signable, signer);
    const hash = await client.sendTransaction(finalized);
    const hashHex = hash.toString();
    const summary = await client.waitForTransactionFinalization(hash, 120000);
    return { hashHex, summary };
}

export function findKey(obj, key) {
    if (obj && typeof obj === 'object') {
        if (key in obj) return obj[key];
        for (const v of Object.values(obj)) {
            const r = findKey(v, key);
            if (r !== undefined) return r;
        }
    }
    return undefined;
}
