// Probe: run issuance up to the id-verifier page and dump its HTML + forms.
import * as bip39 from 'bip39';
import fs from 'node:fs';
import path from 'node:path';
import {
    ConcordiumGRPCWebClient,
    ConcordiumHdWallet,
    createIdentityRequestWithKeys,
} from '@concordium/web-sdk';

const WORK = path.resolve(process.env.HOME, 'workspace/concordium/mandatemart-verified/identity-cli');
const WALLET_PROXY = 'https://wallet-proxy.testnet.concordium.com';

const mnemonic = bip39.generateMnemonic(256);
const wallet = ConcordiumHdWallet.fromSeedPhrase(mnemonic, 'Testnet');
const providers = await (await fetch(`${WALLET_PROXY}/v1/ip_info`)).json();
const provider = providers.find((p) => p.ipInfo.ipIdentity === 0);
const client = new ConcordiumGRPCWebClient('https://grpc.testnet.concordium.com', 20000);
const globalContext = await client.getCryptographicParameters();
const idRequest = createIdentityRequestWithKeys({
    ipInfo: provider.ipInfo,
    globalContext,
    arsInfos: provider.arsInfos,
    idCredSec: wallet.getIdCredSec(0, 0).toString('hex'),
    prfKey: wallet.getPrfKey(0, 0).toString('hex'),
    blindingRandomness: wallet.getSignatureBlindingRandomness(0, 0).toString('hex'),
    arThreshold: 2,
});
const params = new URLSearchParams({
    scope: 'identity',
    response_type: 'code',
    redirect_uri: 'http://localhost:3000/confirm-identity',
    state: JSON.stringify({ idObjectRequest: idRequest }),
});
const startUrl = `${provider.metadata.issuanceStart}?${params.toString()}`;
const r1 = await fetch(startUrl, { redirect: 'manual' });
console.log('hop1:', r1.status, r1.headers.get('location')?.slice(0, 160));
const verifyUrl = r1.headers.get('location');
const r2 = await fetch(verifyUrl, { redirect: 'manual' });
console.log('hop2:', r2.status, 'location:', r2.headers.get('location'));
const html = await r2.text();
fs.writeFileSync(path.join(WORK, 'verify-page.html'), html);
console.log('saved verify-page.html, bytes:', html.length);
// print only form/script-relevant lines (no secrets in this page)
for (const line of html.split('\n')) {
    if (/form|action=|button|fetch\(|XMLHttpRequest|api\/|method=/i.test(line)) {
        console.log(line.trim().slice(0, 300));
    }
}
