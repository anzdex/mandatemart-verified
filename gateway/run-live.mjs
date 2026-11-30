// Launcher gateway mode LIVE (x402 Concordium) untuk E2E.
// Merakit env dari HSK .env + Concordium .env + registration.json IN-PROCESS
// (tidak pernah print secret), lalu menjalankan node dist/index.js.
// Usage: node run-live.mjs [port] — log ke gateway-live.log
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = process.argv[2] || '3001';

function parseEnv(p) {
    const out = {};
    for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
        const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
        if (m) out[m[1]] = m[2].trim();
    }
    return out;
}
const hsk = parseEnv(path.join(process.env.HOME, 'workspace/dorahacks/hsk-chain/mandatemart/.env'));
const ccd = parseEnv(path.join(ROOT, '.env'));
const deployments = JSON.parse(fs.readFileSync(path.join(ROOT, 'deployments.json'), 'utf8'));
const reg = JSON.parse(fs.readFileSync(path.join(ROOT, 'concordium/registration.json'), 'utf8'));

const env = {
    ...process.env,
    PORT: port,
    BUYER_PRIVATE_KEY: hsk.BUYER_PRIVATE_KEY,
    SELLER_PRIVATE_KEY: hsk.SELLER_PRIVATE_KEY,
    RELAYER_PRIVATE_KEY: hsk.DEPLOYER_PRIVATE_KEY,
    MOCK_USDC_ADDRESS: deployments.MockUSDC,
    MANDATE_RECEIPT_ADDRESS: deployments.MandateReceipt,
    MANDATE_ESCROW_ADDRESS: deployments.MandateEscrow,
    CCD_SELLER_ADDRESS: ccd.CONCORDIUM_ACCOUNT_ADDRESS,
    CCD_FACILITATOR_ADDRESS: ccd.CONCORDIUM_ACCOUNT_ADDRESS,
    CCD_FACILITATOR_PRIVATE_KEY: ccd.CONCORDIUM_ACCOUNT_SIGNING_KEY,
    CCD_SELLER_BADGE: reg.seller.badge,
    CCD_BUYER_BADGE: reg.buyer.badge,
    X402_CCD_FACILITATOR: 'live',
    CCD_BADGE_ENFORCEMENT: process.env.CCD_BADGE_ENFORCEMENT || 'warn',
};

const logFile = fs.openSync(path.join(ROOT, 'gateway', 'gateway-live.log'), 'a');
const child = spawn('node', ['dist/index.js'], { cwd: path.join(ROOT, 'gateway'), env, stdio: ['ignore', logFile, logFile] });
console.log(`gateway live started pid=${child.pid} port=${port} (log: gateway/gateway-live.log)`);
fs.writeFileSync(path.join(ROOT, 'gateway', 'gateway-live.pid'), String(child.pid));
child.on('exit', (code) => console.log('gateway exited:', code));
