// CLI-only Concordium testnet identity + account creation.
// Protocol mirrors the official example wallet (Concordium/concordium-node-sdk-js,
// examples/wallet) and the browser wallet:
//  1. mnemonic -> ConcordiumHdWallet
//  2. ip_info from wallet-proxy (testnet IP 0 = mock, no documents)
//  3. global cryptographic parameters via grpc-web node
//  4. createIdentityRequestWithKeys -> GET issuanceStart?scope=identity&response_type=code
//     &redirect_uri=...&state={"idObjectRequest":...} -> 302 to redirect_uri#code_uri=<url>
//  5. poll code_uri until {status:'done'} -> token.identityObject.value
//  6. createCredentialPayloadNoSeed -> sign -> serialize -> sendCredentialDeploymentTransaction
//  7. faucet PUT testnetGTUDrop
// Secrets are written ONLY to .env (mode 0600). Never printed.
import * as bip39 from 'bip39';
import fs from 'node:fs';
import path from 'node:path';

import {
    AttributesKeys,
    ConcordiumGRPCWebClient,
    ConcordiumHdWallet,
    TransactionExpiry,
    createIdentityRequestWithKeys,
    createCredentialPayloadNoSeed,
    getAccountAddress,
    serializeCredentialDeploymentPayload,
    signCredentialTransaction,
} from '@concordium/web-sdk';

const DIR = path.resolve(process.env.HOME, 'workspace/concordium/mandatemart-verified');
const WORK = path.join(DIR, 'identity-cli');
const WALLET_PROXY = 'https://wallet-proxy.testnet.concordium.com';
const IP_IDENTITY = 0; // Concordium testnet IP (mock)
const IDENTITY_INDEX = 0;
const CRED_NUMBER = 0;
const REDIRECT_URI = 'http://localhost:3000/confirm-identity';

const log = (...a) => console.log('[step]', ...a);
const save = (name, obj) => {
    const p = path.join(WORK, name);
    fs.writeFileSync(p, typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2));
    fs.chmodSync(p, 0o600);
    log('saved', name);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
    // 1. Fresh mnemonic (24 words)
    const mnemonic = bip39.generateMnemonic(256);
    const seedAsHex = (await bip39.mnemonicToSeed(mnemonic)).toString('hex');
    const wallet = ConcordiumHdWallet.fromSeedPhrase(mnemonic, 'Testnet');
    log('mnemonic generated (24 words, NOT printed)');

    // 2. Identity providers from wallet-proxy
    const ipRes = await fetch(`${WALLET_PROXY}/v1/ip_info`);
    if (!ipRes.ok) throw new Error(`ip_info failed: ${ipRes.status}`);
    const providers = await ipRes.json();
    const provider = providers.find((p) => p.ipInfo.ipIdentity === IP_IDENTITY);
    if (!provider) throw new Error('testnet IP 0 not found');
    log('IP:', provider.ipInfo.ipDescription.name, '| issuanceStart:', provider.metadata.issuanceStart);
    save('ip_info.json', providers);

    // 3. Cryptographic parameters via grpc-web
    const client = new ConcordiumGRPCWebClient('https://grpc.testnet.concordium.com', 20000);
    const globalContext = await client.getCryptographicParameters();
    log('globalContext fetched');

    // 4. Identity request (WithKeys, as in the official example wallet)
    const arThreshold = Math.min(Object.keys(provider.arsInfos).length - 1, 255);
    const idCredSec = wallet.getIdCredSec(IP_IDENTITY, IDENTITY_INDEX).toString('hex');
    const prfKey = wallet.getPrfKey(IP_IDENTITY, IDENTITY_INDEX).toString('hex');
    const blindingRandomness = wallet
        .getSignatureBlindingRandomness(IP_IDENTITY, IDENTITY_INDEX)
        .toString('hex');
    const idRequest = createIdentityRequestWithKeys({
        ipInfo: provider.ipInfo,
        globalContext,
        arsInfos: provider.arsInfos,
        idCredSec,
        prfKey,
        blindingRandomness,
        arThreshold,
    });
    save('identity-request.json', idRequest);
    log('identity request created (v' + idRequest.v + ')');

    // 5. OAuth2-style issuance start: GET with state, expect 302 redirect.
    const params = new URLSearchParams({
        scope: 'identity',
        response_type: 'code',
        redirect_uri: REDIRECT_URI,
        state: JSON.stringify({ idObjectRequest: idRequest }),
    });
    const startUrl = `${provider.metadata.issuanceStart}?${params.toString()}`;
    // Follow the redirect chain manually: id-service -> id-verifier (mock IP form page).
    let nextUrl = startUrl;
    let codeUri = null;
    let cookies = '';
    for (let hop = 0; hop < 10 && !codeUri; hop++) {
        const res = await fetch(nextUrl, { redirect: 'manual', headers: cookies ? { Cookie: cookies } : {} });
        const setCookie = res.headers.getSetCookie?.();
        if (setCookie?.length) cookies = setCookie.map((c) => c.split(';')[0]).join('; ');
        log(`redirect hop ${hop + 1}: ${res.status} ${nextUrl.slice(0, 100)}...`);
        const loc = res.headers.get('location');
        if (res.status === 200 && res.headers.get('content-type')?.includes('text/html')) {
            // Mock IP verification form page: submit fictional test attributes.
            const html = await res.text();
            const hidden = {};
            for (const m of html.matchAll(/<input[^>]*type="hidden"[^>]*>/g)) {
                const name = m[0].match(/name="([^"]+)"/)?.[1];
                const value = m[0].match(/value="([^"]*)"/)?.[1];
                if (name) hidden[name] = value ?? '';
            }
            log('verify form hidden fields:', Object.keys(hidden).join(','));
            const formBody = new URLSearchParams({
                ...hidden,
                firstName: 'Mira',
                lastName: 'Lindholm',
                sex: '1',
                dob: '19900115',
                countryOfResidence: 'DK',
                nationality: 'DK',
                idDocType: '1',
                idDocNo: 'TEST-DOC-123456',
                idDocIssuer: 'DK',
                idDocIssuedAt: '20240115',
                idDocExpiresAt: '20310115',
                nationalIdNo: 'TEST-N-123456',
                taxIdNo: 'TEST-T-123456',
                expiry: '2030-06',
            });
            const submitRes = await fetch('https://id-verifier.testnet.concordium.com/api/submit', {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...(cookies ? { Cookie: cookies } : {}) },
                body: formBody.toString(),
                redirect: 'manual',
            });
            log('form submit status:', submitRes.status);
            const submitLoc = submitRes.headers.get('location');
            log('  -> Location:', (submitLoc ?? '(none)').slice(0, 130));
            if (submitLoc?.includes('#code_uri=')) {
                codeUri = submitLoc.split('#code_uri=')[1];
                break;
            }
            if (submitLoc?.includes('code_uri=')) {
                codeUri = submitLoc.split('code_uri=')[1].split('&')[0];
                break;
            }
            if (!submitLoc) {
                console.log('submit body:', (await submitRes.text()).slice(0, 500));
                throw new Error('form submit did not redirect to code_uri');
            }
            nextUrl = new URL(submitLoc, 'https://id-verifier.testnet.concordium.com').toString();
            continue;
        }
        if (!loc) {
            console.log('no Location header; body:', (await res.text()).slice(0, 500));
            throw new Error('identity provider redirect chain ended without Location');
        }
        log('  -> Location:', loc.slice(0, 130) + (loc.length > 130 ? '...' : ''));
        if (loc.includes('#code_uri=')) {
            codeUri = loc.split('#code_uri=')[1];
            break;
        }
        if (loc.includes('code_uri=')) {
            codeUri = loc.split('code_uri=')[1].split('&')[0];
            break;
        }
        nextUrl = new URL(loc, nextUrl).toString();
    }
    if (!codeUri) throw new Error('no code_uri found in redirect chain');
    log('code_uri:', codeUri.slice(0, 120) + '...');

    // 6. Poll the code_uri until the identity object is ready.
    let idObject = null;
    for (let i = 0; i < 60; i++) {
        await sleep(5000);
        const r = await fetch(codeUri);
        const body = await r.json();
        log(`identity poll ${i + 1}: status=${body.status}`);
        if (body.status === 'done') {
            idObject = body.token.identityObject.value;
            break;
        }
        if (body.status === 'error') throw new Error('identity issuance error: ' + JSON.stringify(body).slice(0, 500));
    }
    if (!idObject) throw new Error('identity object not ready after ~5 min');
    save('identity-object.json', idObject);
    log('identity object received');

    // 7. Credential payload for a new account (NoSeed, as in the official example wallet)
    const publicKey = wallet.getAccountPublicKey(IP_IDENTITY, IDENTITY_INDEX, CRED_NUMBER).toString('hex');
    const credentialPublicKeys = { keys: { 0: { schemeId: 'Ed25519', verifyKey: publicKey } }, threshold: 1 };
    const attributeRandomness = {};
    for (const k of Object.keys(AttributesKeys)) {
        if (isNaN(Number(k))) {
            attributeRandomness[k] = wallet
                .getAttributeCommitmentRandomness(IP_IDENTITY, IDENTITY_INDEX, CRED_NUMBER, k)
                .toString('hex');
        }
    }
    const expiry = TransactionExpiry.fromDate(new Date(Date.now() + 360000));
    const credential = createCredentialPayloadNoSeed(
        {
            ipInfo: provider.ipInfo,
            globalContext,
            arsInfos: provider.arsInfos,
            idObject,
            revealedAttributes: [],
            credNumber: CRED_NUMBER,
            idCredSec,
            prfKey,
            sigRetrievelRandomness: blindingRandomness,
            credentialPublicKeys,
            attributeRandomness,
        },
        expiry
    );
    save('credential-payload.json', credential);
    const accountAddress = getAccountAddress(credential.unsignedCdi.credId);
    const addr = accountAddress.address ?? String(accountAddress);
    log('derived account address:', addr);

    // 8. Sign + submit credential deployment
    const signingKey = wallet.getAccountSigningKey(IP_IDENTITY, IDENTITY_INDEX, CRED_NUMBER).toString('hex');
    const signature = await signCredentialTransaction(credential, signingKey);
    const rawPayload = serializeCredentialDeploymentPayload([signature], credential);
    const txHash = await client.sendCredentialDeploymentTransaction(rawPayload, credential.expiry);
    log('credential deployment submitted, tx hash:', String(txHash));
    save('deploy-tx.json', { txHash: String(txHash), accountAddress: addr });

    // 9. Wait for account to appear on chain
    let accountInfo = null;
    for (let i = 0; i < 30; i++) {
        await sleep(10000);
        try {
            accountInfo = await client.getAccountInfo(accountAddress);
            if (accountInfo && accountInfo.type !== 'Unknown') break;
        } catch (e) {
            log(`account poll ${i + 1}: not yet visible`);
        }
    }
    if (!accountInfo) throw new Error('account did not appear on chain after ~5 min');
    log('account on chain');

    // 10. Faucet
    const faucetRes = await fetch(`${WALLET_PROXY}/v0/testnetGTUDrop/${addr}`, { method: 'PUT' });
    log('faucet PUT status:', faucetRes.status, (await faucetRes.text()).slice(0, 300));

    // 11. Poll balance until faucet lands
    let finalBalance = null;
    for (let i = 0; i < 18; i++) {
        await sleep(10000);
        try {
            const info = await client.getAccountInfo(accountAddress);
            finalBalance = info.accountAmount?.microCcdAmount?.toString?.() ?? null;
            log(`balance poll ${i + 1}:`, finalBalance);
            if (finalBalance && BigInt(finalBalance) > 0n) break;
        } catch (e) {
            log(`balance poll ${i + 1} error:`, String(e).slice(0, 120));
        }
    }

    // 12. Save .env (mode 0600) — secrets only here
    const envLines = [
        '# Concordium TESTNET wallet - MandateMart Verified (generated CLI-only, no browser)',
        '# NEVER commit this file. NEVER share seed/mnemonic/private key.',
        `CONCORDIUM_NETWORK=testnet`,
        `CONCORDIUM_ACCOUNT_ADDRESS=${addr}`,
        `CONCORDIUM_MNEMONIC=${mnemonic}`,
        `CONCORDIUM_SEED_HEX=${seedAsHex}`,
        `CONCORDIUM_ID_CRED_SEC=${idCredSec}`,
        `CONCORDIUM_PRF_KEY=${prfKey}`,
        `CONCORDIUM_ACCOUNT_SIGNING_KEY=${signingKey}`,
        `CONCORDIUM_IP_IDENTITY=${IP_IDENTITY}`,
        `CONCORDIUM_IDENTITY_INDEX=${IDENTITY_INDEX}`,
        `CONCORDIUM_CRED_NUMBER=${CRED_NUMBER}`,
        `CONCORDIUM_DEPLOY_TX_HASH=${txHash}`,
        `CONCORDIUM_FAUCET_BALANCE_MICROCCD=${finalBalance ?? ''}`,
        `CONCORDIUM_NODE_GRPC=grpc.testnet.concordium.com:20000`,
        `CONCORDIUM_WALLET_PROXY=https://wallet-proxy.testnet.concordium.com`,
        '',
    ].join('\n');
    const envPath = path.join(DIR, '.env');
    fs.writeFileSync(envPath, envLines);
    fs.chmodSync(envPath, 0o600);
    log('.env written (mode 0600):', envPath);

    console.log(JSON.stringify({ accountAddress: addr, txHash: String(txHash), finalBalanceMicroCcd: finalBalance }, null, 2));
}

main().catch((e) => {
    console.error('FAILED:', e);
    process.exit(1);
});
