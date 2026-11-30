// Akun Concordium testnet KEDUA (buyer x402) dari mnemonic yang sama:
// credNumber=1 di bawah identitas mock yang sama (ip 0, identity 0).
// Identitas TIDAK dibuat ulang — hanya credential deployment baru.
// CATATAN: createCredentialPayloadNoSeed PANIC (WASM "unreachable") di SDK ini
// — dipakai varian createCredentialPayload (seed) yang terbukti jalan.
// Kunci buyer disimpan di identity-cli/buyer-account.json (mode 0600).
// TIDAK PERNAH print mnemonic/seed/private key.
import fs from 'node:fs';
import path from 'node:path';
import {
    ConcordiumGRPCWebClient,
    ConcordiumHdWallet,
    TransactionExpiry,
    createCredentialPayload,
    getAccountAddress,
    serializeCredentialDeploymentPayload,
    signCredentialTransaction,
    AccountAddress,
    CcdAmount,
    Transaction,
    buildBasicAccountSigner,
} from '@concordium/web-sdk';
import { loadEnvFile, DIR, WORK, sleep } from './ccd.mjs';

const CRED_NUMBER = 1;
const IP_IDENTITY = 0;
const IDENTITY_INDEX = 0;
const OUT = path.join(WORK, 'buyer-account.json');

async function main() {
    const env = loadEnvFile(path.join(DIR, '.env'));
    const wallet = ConcordiumHdWallet.fromSeedPhrase(env.CONCORDIUM_MNEMONIC, 'Testnet');
    const idObject = JSON.parse(fs.readFileSync(path.join(WORK, 'identity-object.json'), 'utf8'));
    const providers = JSON.parse(fs.readFileSync(path.join(WORK, 'ip_info.json'), 'utf8'));
    const provider = providers.find((p) => p.ipInfo.ipIdentity === IP_IDENTITY);
    const client = new ConcordiumGRPCWebClient('https://grpc.testnet.concordium.com', 20000);
    const globalContext = await client.getCryptographicParameters();

    const expiry = TransactionExpiry.fromDate(new Date(Date.now() + 360000));
    const credential = createCredentialPayload(
        {
            ipInfo: provider.ipInfo,
            globalContext,
            arsInfos: provider.arsInfos,
            idObject,
            revealedAttributes: [],
            credNumber: CRED_NUMBER,
            seedAsHex: env.CONCORDIUM_SEED_HEX,
            net: 'Testnet',
            identityIndex: IDENTITY_INDEX,
        },
        expiry,
    );
    const accountAddress = getAccountAddress(credential.unsignedCdi.credId);
    const addr = accountAddress.address ?? String(accountAddress);
    console.log('[buyer] derived account:', addr);

    const signingKey = wallet.getAccountSigningKey(IP_IDENTITY, IDENTITY_INDEX, CRED_NUMBER).toString('hex');
    const signature = await signCredentialTransaction(credential, signingKey);
    const rawPayload = serializeCredentialDeploymentPayload([signature], credential);
    const txHash = await client.sendCredentialDeploymentTransaction(rawPayload, credential.expiry);
    console.log('[buyer] credential deployment tx:', String(txHash));

    let info = null;
    for (let i = 0; i < 30; i++) {
        await sleep(10000);
        try {
            info = await client.getAccountInfo(accountAddress);
            if (info && info.type !== 'Unknown') break;
        } catch { /* not yet */ }
    }
    if (!info) throw new Error('buyer account did not appear on chain');
    console.log('[buyer] account on chain');

    // Danai 2 CCD dari akun utama (transfer biasa via grpc-web).
    const sender = AccountAddress.fromBase58(env.CONCORDIUM_ACCOUNT_ADDRESS);
    const senderSigner = buildBasicAccountSigner(env.CONCORDIUM_ACCOUNT_SIGNING_KEY);
    const { nonce } = await client.getNextAccountNonce(sender);
    const fundTx = Transaction.transfer({
        toAddress: AccountAddress.fromBase58(addr),
        amount: CcdAmount.fromMicroCcd(2_000_000n),
    });
    const signable = fundTx
        .addMetadata({ sender, nonce, expiry: TransactionExpiry.fromDate(new Date(Date.now() + 600000)) })
        .build();
    const finalized = await Transaction.signAndFinalize(signable, senderSigner);
    const fundHash = await client.sendTransaction(finalized);
    await client.waitForTransactionFinalization(fundHash, 120000);
    console.log('[buyer] funded 2 CCD, tx:', fundHash.toString());

    const balance = await client.getAccountInfo(accountAddress);
    const micro = balance.accountAmount?.microCcdAmount?.toString?.() ?? '?';
    console.log('[buyer] balance microCCD:', micro);

    fs.writeFileSync(
        OUT,
        JSON.stringify({ accountAddress: addr, signingKey, credentialDeploymentTxHash: String(txHash), fundingTxHash: fundHash.toString(), balanceMicroCcd: micro }, null, 2),
    );
    fs.chmodSync(OUT, 0o600);
    console.log('[buyer] saved:', OUT);
    console.log(JSON.stringify({ accountAddress: addr, balanceMicroCcd: micro, fundingTxHash: fundHash.toString() }));
}

main().catch((e) => {
    console.error('FAILED:', e);
    process.exit(1);
});
