// Registrasi 2 agent MandateMart Verified di Agent Registry testnet.
// Alur: build_agent_card (pra-mint) -> CIS-8 link -> build_register (mint)
//      -> two-pass badge (build_agent_badge + build_set_agent_uri) -> verify.
// State disimpan di ../concordium/registration.json (resume per langkah).
// Secrets TIDAK PERNAH di-print.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { hexToBytes } from 'viem';
import {
    DIR, WORK, OWNER, REST_BASE, loadHskEnv, mcpCall, submitUpdate,
    grpcClient, ccdSigner, safeJson, findKey, sleep,
} from './ccd.mjs';

const REG_FILE = path.join(DIR, 'concordium', 'registration.json');
const CARDS_DIR = path.join(DIR, 'concordium', 'agent-cards');
const VERIFY_DIR = path.join(DIR, 'concordium', 'verification');
fs.mkdirSync(VERIFY_DIR, { recursive: true });

const SELLER_EVM = '0xB1EB273021300e14834d7b3a210B8b3Fe8cfCa7B';
const BUYER_EVM = '0x8D96944c9EEB88857A8d66b59324127C83c10a3F';
const REPO = 'https://github.com/anzdex/mandatemart-verified';
const CARD_URL = (role) =>
    `https://raw.githubusercontent.com/anzdex/mandatemart-verified/main/concordium/agent-cards/${role}-agent-card.json`;

function loadReg() {
    try { return JSON.parse(fs.readFileSync(REG_FILE, 'utf8')); } catch { return {}; }
}
function saveReg(reg) {
    fs.writeFileSync(REG_FILE, JSON.stringify(reg, null, 2));
}
const log = (...a) => console.log('[reg]', ...a);

const AGENTS = {
    seller: {
        role: 'seller',
        evmAddress: SELLER_EVM,
        name: 'MandateMart Seller',
        description: 'Sells on-chain address reports (balance, transaction count, last 5 transactions) built from live HSK testnet RPC data. Issues signed EIP-712 cart mandates; only trades with verified buyer agents.',
        skills: [
            { id: 'report.deliver', name: 'Deliver address report', description: 'Build an address report from live RPC data and deliver it after payment.', tags: ['a2a', 'report'] },
            { id: 'mandate.issue', name: 'Issue cart mandate', description: 'Sign an EIP-712 cart mandate for a requested report.', tags: ['eip-712', 'mandate'] },
        ],
    },
    buyer: {
        role: 'buyer',
        evmAddress: BUYER_EVM,
        name: 'MandateMart Buyer',
        description: 'Buys on-chain address reports (balance, transaction count, last 5 transactions) from verified sellers and pays with signed mandates (EIP-712 cart + EIP-3009 payment) or x402 on Concordium testnet.',
        skills: [
            { id: 'report.request', name: 'Request address report', description: 'Ask a verified seller agent for an on-chain address report.', tags: ['a2a', 'report', 'mandate'] },
            { id: 'mandate.sign', name: 'Sign payment mandate', description: 'Sign an EIP-712 cart mandate and an EIP-3009 payment mandate under the spending policy (0.50/tx, 5.00/day).', tags: ['eip-712', 'eip-3009', 'payment'] },
            { id: 'x402.pay', name: 'Pay via x402', description: 'Settle a report purchase through the x402 exact scheme on Concordium testnet.', tags: ['x402', 'concordium', 'payment'] },
        ],
    },
};

function evmAccount(role) {
    const env = loadHskEnv();
    const key = role === 'seller' ? env.SELLER_PRIVATE_KEY : env.BUYER_PRIVATE_KEY;
    const acc = privateKeyToAccount(key);
    return { account: acc, publicKeyHex: acc.publicKey.slice(2) }; // tanpa 0x
}

async function stepCards() {
    const reg = loadReg();
    for (const role of ['seller', 'buyer']) {
        const a = AGENTS[role];
        const { data, isError } = await mcpCall('build_agent_card', {
            name: a.name,
            description: a.description,
            agent_uri: CARD_URL(role),
            owner_account: OWNER,
            version: '1.0.0',
            skills: a.skills,
            provider: { organization: 'Rajonjr', url: REPO },
            network: 'testnet',
        });
        if (isError) throw new Error('build_agent_card ' + role + ' error: ' + safeJson(data).slice(0, 500));
        log(role, 'build_agent_card keys:', Object.keys(data).join(','));
        // Cari kartu + hash di respons (bentuk bisa bervariasi) — dump untuk inspeksi.
        fs.writeFileSync(path.join(WORK, `build-agent-card-${role}.json`), safeJson(data));
        const cardText = typeof data.agent_card_json === 'string' ? data.agent_card_json
            : data.agent_card_json ? safeJson(data.agent_card_json)
            : typeof data.agent_card === 'string' ? data.agent_card
            : data.card ? safeJson(data.card)
            : data.agentCard ? safeJson(data.agentCard)
            : null;
        const sha = data.metadata_hash_hex ?? data.sha256 ?? data.hash ?? null;
        log(role, 'sha:', sha, '| card found:', !!cardText);
        if (cardText) {
            const bytes = Buffer.from(cardText, 'utf8');
            const computed = crypto.createHash('sha256').update(bytes).digest('hex');
            log(role, 'computed sha256:', computed, '| match tool:', computed === sha);
            fs.writeFileSync(path.join(CARDS_DIR, `${role}-agent-card.json`), cardText);
            reg[role] = { ...reg[role], cardSha256: computed, cardUrl: CARD_URL(role) };
        }
        reg[role] = { ...reg[role], buildAgentCardRaw: data };
        saveReg(reg);
    }
    console.log('CARDS DONE');
}

async function stepInspectBuilders() {
    // Panggil builder tanpa submit — untuk melihat schema_json + receive name.
    const reg = loadReg();
    const seller = evmAccount('seller');
    const { data: canon } = await mcpCall('build_cis8_canonical_bytes', {
        network: 'testnet',
        concordium_account: OWNER,
        external_namespace: 'eip155:133',
        external_key_namespace: 'eip155:133',
        external_key_type: 'secp256k1-uncompressed',
        external_public_key_hex: seller.publicKeyHex,
        proof_scheme: 'ethereum-personal-sign',
    });
    fs.writeFileSync(path.join(WORK, 'cis8-canonical-seller.json'), safeJson(canon));
    log('canonical bytes keys:', Object.keys(canon).join(','));
    const canonHex = canon.bytes_hex ?? canon.canonical_bytes_hex ?? canon.canonicalBytes ?? canon.hex ?? null;
    log('canonical hex present:', !!canonHex, '| len:', canonHex?.length);
    const sig = await seller.account.signMessage({ message: { raw: hexToBytes('0x' + canonHex) } });
    log('personal-sign sig len:', sig.length);
    const { data: build } = await mcpCall('build_cis8_register', {
        network: 'testnet',
        external_key: { namespace: 'eip155:133', key_type: 'secp256k1-uncompressed', public_key_hex: seller.publicKeyHex },
        proof: { scheme: 'ethereum-personal-sign', signature_hex: sig.slice(2) },
        sender: OWNER,
    });
    fs.writeFileSync(path.join(WORK, 'build-cis8-register-seller.json'), safeJson(build));
    log('build_cis8_register keys:', Object.keys(build).join(','));
    console.log('BUILD_CIS8:', safeJson(build).slice(0, 1500));
    const { data: regBuild } = await mcpCall('build_register', {
        network: 'testnet',
        sender: OWNER,
        agent_uri: CARD_URL('seller'),
        metadata_hash_hex: reg.seller?.cardSha256 ?? '00'.repeat(32),
        external_reference: {
            contract_address: { index: 12801, subindex: 0 },
            kind: 'Cis8',
            key: { namespace: 'eip155:133', key_type: 'secp256k1-uncompressed', public_key_hex: seller.publicKeyHex },
        },
    });
    fs.writeFileSync(path.join(WORK, 'build-register-seller.json'), safeJson(regBuild));
    log('build_register keys:', Object.keys(regBuild).join(','));
    console.log('BUILD_REGISTER:', safeJson(regBuild).slice(0, 1500));
}

function compressPubkey(uncompressedHex) {
    const b = Buffer.from(uncompressedHex, 'hex');
    if (b.length !== 65 || b[0] !== 0x04) throw new Error('not uncompressed secp256k1');
    const prefix = (b[64] & 1) ? 0x03 : 0x02;
    return Buffer.concat([Buffer.from([prefix]), b.subarray(1, 33)]).toString('hex');
}

async function stepCis8(role) {
    const reg = loadReg();
    if (reg[role]?.cis8TxHash) { log(role, 'CIS-8 already done:', reg[role].cis8TxHash); return; }
    const a = AGENTS[role];
    const { account, publicKeyHex: uncompressedHex } = evmAccount(role);
    const keyType = process.env.CIS8_KEY_TYPE ?? 'secp256k1-uncompressed';
    const publicKeyHex = keyType === 'secp256k1-compressed' ? compressPubkey(uncompressedHex) : uncompressedHex;
    log(role, 'key_type:', keyType, '| pubkey len:', publicKeyHex.length / 2, 'bytes');
    const client = grpcClient();
    const keys = ccdSigner();
    const { data: canon } = await mcpCall('build_cis8_canonical_bytes', {
        network: 'testnet',
        concordium_account: OWNER,
        external_namespace: 'eip155:133',
        external_key_namespace: 'eip155:133',
        external_key_type: keyType,
        external_public_key_hex: publicKeyHex,
        proof_scheme: 'ethereum-personal-sign',
    });
    const canonHex = canon.bytes_hex;
    let sig = await account.signMessage({ message: { raw: hexToBytes('0x' + canonHex) } });
    if (process.env.CIS8_V_NORM === '1') {
        // Normalisasi v 27/28 -> 0/1 (beberapa verifier Rust RecoveryId hanya terima 0/1).
        const v = parseInt(sig.slice(-2), 16);
        sig = sig.slice(0, -2) + (v - 27).toString(16).padStart(2, '0');
        log(role, 'signature v normalized 27/28 -> 0/1');
    }
    const { data: build, isError } = await mcpCall('build_cis8_register', {
        network: 'testnet',
        external_key: { namespace: 'eip155:133', key_type: keyType, public_key_hex: publicKeyHex },
        proof: { scheme: 'ethereum-personal-sign', signature_hex: sig.slice(2) },
        sender: OWNER,
    });
    if (isError) throw new Error('build_cis8_register error: ' + safeJson(build).slice(0, 500));
    log(role, 'receive:', build.receive_name, '| suggested_energy:', build.suggested_energy);
    const { hashHex, summary } = await submitUpdate(client, keys, 12801, build.receive_name, build.parameter_hex, build.suggested_energy ?? 30000);
    log(role, 'CIS-8 register tx:', hashHex);
    fs.writeFileSync(path.join(WORK, `cis8-register-${role}-summary.json`), safeJson(summary));
    reg[role] = { ...reg[role], cis8TxHash: hashHex, publicKeyHex, keyType };
    saveReg(reg);
    // Verifikasi binding
    const { data: owner } = await mcpCall('owner_of_key', {
        external_key: { namespace: 'eip155:133', key_type: keyType, public_key_hex: publicKeyHex },
        network: 'testnet',
    });
    log(role, 'owner_of_key:', safeJson(owner).slice(0, 300));
    // Kontrak menyimpan kunci secp256k1 dalam bentuk compressed — pakai bentuk
    // tersimpan ini untuk build_register (harus cocok persis dengan CIS-8).
    const storedKey = owner?.external_key ?? { namespace: 'eip155:133', key_type: keyType, public_key_hex: publicKeyHex };
    reg[role] = { ...reg[role], cis8OwnerCheck: owner, cis8StoredKey: storedKey };
    saveReg(reg);
    console.log('CIS8 DONE', role, hashHex);
}

async function stepRegister(role) {
    const reg = loadReg();
    if (reg[role]?.tokenId !== undefined) { log(role, 'already registered, token:', reg[role].tokenId); return; }
    const a = AGENTS[role];
    const storedKey = reg[role]?.cis8StoredKey;
    if (!storedKey) throw new Error('no cis8StoredKey for ' + role + ' — run cis8 first');
    const publicKeyHex = storedKey.public_key_hex;
    const keyType = storedKey.key_type;
    log(role, 'register with stored CIS-8 key:', keyType, publicKeyHex.slice(0, 12) + '…');
    const client = grpcClient();
    const keys = ccdSigner();
    const { data: build, isError } = await mcpCall('build_register', {
        network: 'testnet',
        sender: OWNER,
        agent_uri: CARD_URL(role),
        metadata_hash_hex: reg[role]?.cardSha256,
        external_reference: {
            contract_address: { index: 12801, subindex: 0 },
            kind: 'Cis8',
            key: { namespace: 'eip155:133', key_type: keyType, public_key_hex: publicKeyHex },
        },
    });
    if (isError) throw new Error('build_register error: ' + safeJson(build).slice(0, 500));
    log(role, 'receive:', build.receive_name, '| suggested_energy:', build.suggested_energy);
    // Dry-run gratis via invokeContract sebelum kirim on-chain.
    const { ConcordiumGRPCWebClient, ContractAddress, ReceiveName, Parameter, AccountAddress } = await import('@concordium/web-sdk');
    const dryClient = new ConcordiumGRPCWebClient('https://grpc.testnet.concordium.com', 20000);
    const dry = await dryClient.invokeContract({
        contract: ContractAddress.create(12802, 0),
        invoker: AccountAddress.fromBase58(OWNER),
        method: ReceiveName.fromString(build.receive_name),
        parameter: Parameter.fromHexString(build.parameter_hex),
    });
    log(role, 'dry-run tag:', dry.tag);
    if (dry.tag !== 'success') throw new Error('register dry-run failed: ' + safeJson(dry.reason ?? dry).slice(0, 500));
    const { hashHex, summary } = await submitUpdate(client, keys, 12802, build.receive_name, build.parameter_hex, build.suggested_energy ?? 30000);
    log(role, 'register tx:', hashHex);
    fs.writeFileSync(path.join(WORK, `register-${role}-summary.json`), safeJson(summary));
    reg[role] = { ...reg[role], registerTxHash: hashHex };
    saveReg(reg);
    // Cari token_id: coba agents_by_owner (indexer) lalu recent_registrations
    let tokenId = null;
    for (let attempt = 0; attempt < 6 && tokenId === null; attempt++) {
        await sleep(10000);
        try {
            const { data } = await mcpCall('agents_by_owner', { owner_account: OWNER, network: 'testnet', limit: 10 });
            log(role, 'agents_by_owner attempt', attempt + 1, ':', safeJson(data).slice(0, 400));
            const list = Array.isArray(data) ? data : data?.agents ?? data?.result ?? [];
            const mine = (Array.isArray(list) ? list : []).filter((x) => {
                const uri = x.agent_uri ?? x.agentUri ?? '';
                return String(uri).includes(`${role}-agent-card.json`);
            });
            if (mine.length) tokenId = mine[0].token_id ?? mine[0].tokenId ?? null;
        } catch (e) { log(role, 'agents_by_owner error:', String(e).slice(0, 200)); }
    }
    if (tokenId === null) {
        // Fallback: parse outcome events for a token id
        const ev = safeJson(summary);
        log(role, 'token_id not found via indexer; outcome snippet:', ev.slice(0, 1500));
        throw new Error('token_id not resolved for ' + role + ' — inspect register summary');
    }
    const { data: badge } = await mcpCall('token_address', { contract_index: 12802, contract_subindex: 0, token_id: tokenId, network: 'testnet' });
    log(role, 'token_id:', tokenId, '| badge:', safeJson(badge).slice(0, 200));
    reg[role] = { ...reg[role], tokenId, badge: typeof badge === 'string' ? badge : badge?.token_address ?? badge };
    saveReg(reg);
    console.log('REGISTER DONE', role, 'token', tokenId);
}

async function stepBadgePass(role) {
    const reg = loadReg();
    const r = reg[role];
    if (!r?.tokenId) throw new Error('no tokenId for ' + role + ' — run register first');
    if (r?.badgePinned) { log(role, 'badge pass already done'); return; }
    const cardPath = path.join(CARDS_DIR, `${role}-agent-card.json`);
    const cardJson = fs.readFileSync(cardPath, 'utf8');
    const badge = typeof r.badge === 'string' ? r.badge : r.badge?.token_address;
    // 1. get-badge-JSON (bukti + next steps)
    const badgeRes = await fetch(`${REST_BASE}/v1/get-badge-JSON/${badge}?network=testnet`);
    const badgeJson = await badgeRes.json();
    fs.writeFileSync(path.join(VERIFY_DIR, `get-badge-JSON-${role}.json`), JSON.stringify(badgeJson, null, 2));
    log(role, 'get-badge-JSON status:', badgeRes.status);
    // 2. build_agent_badge — merge badge ke kartu
    const { data: merged, isError } = await mcpCall('build_agent_badge', {
        network: 'testnet',
        owner_account: OWNER,
        card_json: cardJson,
        token_id: r.tokenId,
    });
    if (isError) throw new Error('build_agent_badge error: ' + safeJson(merged).slice(0, 500));
    fs.writeFileSync(path.join(WORK, `build-agent-badge-${role}.json`), safeJson(merged));
    const newCard = typeof merged.agent_card_json === 'string' ? merged.agent_card_json
        : merged.card_json ? (typeof merged.card_json === 'string' ? merged.card_json : safeJson(merged.card_json))
        : null;
    const newSha = merged.metadata_hash_hex ?? merged.sha256 ?? null;
    if (!newCard || !newSha) throw new Error('build_agent_badge unexpected shape: ' + Object.keys(merged).join(','));
    const computed = crypto.createHash('sha256').update(Buffer.from(newCard, 'utf8')).digest('hex');
    log(role, 'new sha:', newSha, '| computed:', computed, '| match:', computed === newSha);
    if (computed !== newSha) throw new Error('badge card hash mismatch');
    fs.writeFileSync(cardPath, newCard);
    // 3. Pin hash baru via build_set_agent_uri
    const { data: setUri, isError: setErr } = await mcpCall('build_set_agent_uri', {
        network: 'testnet',
        token_id: r.tokenId,
        agent_uri: CARD_URL(role),
        metadata_hash_hex: newSha,
        sender: OWNER,
    });
    if (setErr) throw new Error('build_set_agent_uri error: ' + safeJson(setUri).slice(0, 500));
    fs.writeFileSync(path.join(WORK, `build-set-agent-uri-${role}.json`), safeJson(setUri));
    log(role, 'set_agent_uri receive:', setUri.receive_name, '| energy:', setUri.suggested_energy);
    const client = grpcClient();
    const keys = ccdSigner();
    const { hashHex, summary } = await submitUpdate(client, keys, 12802, setUri.receive_name, setUri.parameter_hex, setUri.suggested_energy ?? 30000);
    log(role, 'set_agent_uri tx:', hashHex);
    fs.writeFileSync(path.join(WORK, `set-agent-uri-${role}-summary.json`), safeJson(summary));
    reg[role] = { ...reg[role], cardSha256: newSha, badgePinned: true, setAgentUriTxHash: hashHex };
    saveReg(reg);
    // 4. Verifikasi badge-check
    await sleep(5000);
    const chk = await fetch(`${REST_BASE}/v1/badge-check/${badge}?network=testnet`);
    const chkJson = await chk.json();
    fs.writeFileSync(path.join(VERIFY_DIR, `badge-check-${role}.json`), JSON.stringify(chkJson, null, 2));
    log(role, 'badge-check:', safeJson(chkJson).slice(0, 400));
    console.log('BADGE PASS DONE', role);
}

const step = process.argv[2];
if (step === 'cards') await stepCards();
else if (step === 'inspect') await stepInspectBuilders();
else if (step === 'cis8') await stepCis8(process.argv[3]);
else if (step === 'register') await stepRegister(process.argv[3]);
else if (step === 'badgepass') await stepBadgePass(process.argv[3]);
else throw new Error('unknown step: ' + step);
