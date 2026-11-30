# MandateMart Verified — Registration Checklist (Concordium Agent Registry)

> Status: **persiapan selesai 30 Nov 2026 ~02:00 WIB**. Wallet Concordium BELUM ADA —
> semua langkah di bawah ini siap dieksekusi begitu wallet tersedia.
> Deadline submit hackathon: **10 Des 2026 06:59 WIB**.
> Jangan tebak apa pun: semua alamat/indeks di bawah ini **terverifikasi live** via MCP
> `contract_info` (testnet) pada 30 Nov 2026 01:45 WIB.

## 0. Fakta terverifikasi (testnet)

| Item | Nilai terverifikasi |
|---|---|
| CIS-8004 Agent Registry (testnet) | `<12802, 0>` — module `0e574737…7d3eb`, admin `3whdieGHx43KKRwQYbC5pAUdmWZ61B7yreNRU9i36MtdCvajR8` |
| CIS-8 External Key Registry (testnet) | `<12801, 0>` — module `3236c12f…9afd` ✅ **DITEMUKAN** (riset sebelumnya "tidak ditemukan" sudah kedaluwarsa) |
| CAIP-2 chain id testnet | `ccd:4221332d34e1694168c2a0c0b3fd0f27` |
| gRPC testnet | `https://grpc.testnet.concordium.com:20000` (block finalised 51.459.530 saat dicek) |
| Explorer testnet | `https://testnet.ccdscan.io` |
| MCP endpoint | `https://agent-registry-mcp.concordium.com/mcp` (JSON-RPC 2.0, v0.1.0, `tools/list` = **41 tools**) |
| Badge-check REST | `GET https://agent-registry-mcp.concordium.com/v1/badge-check/{badge\|account}` (alias `/v1/check-badge/…`) |
| Mainnet (pembanding saja) | CIS-8004 `<10082,0>`, CIS-8 `<10081,0>`, CAIP-2 `ccd:9dd9ca4d19e9393877d2c44b70f89acb` |

**Bukti live (bukan tebakan):** badge-check testnet pada agent nyata token `1567`
(badge `JyP9UUMcDCwgk4fy8a9dH`, registrasi terbaru saat dicek) mengembalikan
`badge_valid: true`, `status: Active`, `hash_matches_on_chain: true`, `issues: []`,
`expected.contracts: { cis8004: "12802,0", cis8: "12801,0" }`.
`verify-agent-card` untuk badge yang sama mengembalikan `sha256` yang cocok dengan
`metadata_hash` on-chain. Endpoint sehat (`/healthz` → `{"ok":true,"version":"0.1.0"}`).

**Template Agent Card** (sudah ada, jangan edit by hand — diregenerasi di langkah 1):
- `concordium/agent-cards/seller-agent-card.template.json` — Seller EVM
  `0xB1EB273021300e14834d7b3a210B8b3Fe8cfCa7B`
- `concordium/agent-cards/buyer-agent-card.template.json` — Buyer EVM
  `0x8D96944c9EEB88857A8d66b59324127C83c10a3F`
- Keduanya pakai namespace `eip155:133` (HSK testnet), keyType `secp256k1-uncompressed`.
- ⚠️ Template memakai blok top-level `concordium` — itu **bentuk legacy** (masih valid,
  verifier wajib menerima keduanya). Kartu baru yang dihasilkan `build_agent_card`
  memakai bentuk extension di `capabilities.extensions` (URI
  `https://docs.concordium.com/a2a-extensions/concordium-badge/v1`). Pakai output
  `build_agent_card` sebagai kanonik; jangan edit blok Concordium by hand setelah generate.

## 1. Riset MCP — tool yang relevan

Server tidak menyimpan private key: semua tool `build_*` mengembalikan payload
sign-ready `{ hex, schema_json }` yang harus ditandatangani + disubmit wallet.
Default network server = **mainnet** — selalu kirim `"network": "testnet"` di tiap call.

### 1a. Read-only (sudah dicoba live, tanpa wallet)

| Tool | Parameter wajib | Kegunaan + contoh |
|---|---|---|
| `contract_info` | `network` | ✅ Dicoba: `{"network":"testnet"}` → indeks CIS-8004/CIS-8 + module ref + admin (lihat §0). |
| `network_status` | `network` | ✅ Dicoba: gRPC endpoint + block finalised terbaru. |
| `agent_registry_capabilities` | `network` | ✅ Dicoba: 41 tool tersedia di testnet, 0 unavailable, backend chain+indexer terkonfigurasi. |
| `token_address` | `contract_index`, `token_id` (+`contract_subindex`) | Off-chain murni. Contoh: `{contract_index:12802, subindex:0, token_id:1567, network:"testnet"}` → badge `JyP9UUMcDCwgk4fy8a9dH`. |
| `parse_token_address` | `token_address` | Decode badge Base58Check → (contract, subindex, token_id). |
| `agent_by_token_address` | `token_address` (+`network`) | Record lengkap agent dari badge. |
| `agent_of` | `token_id` (+`network`) | Record lengkap agent dari token id (owner, agent_uri, metadata_hash, external_reference, agentWallet, status). |
| `agent_by_external_reference` | `external_reference` (+`network`) | Cari agent dari kunci Cis8 (namespace, key_type, public_key_hex). |
| `agents_by_owner` | `owner_account` (+`limit`, `network`) | Semua agent milik satu akun Concordium. **Butuh indexer.** |
| `agent_of` / `is_active` | `token_id` | `is_active` → `{active, status: "Active"\|"Revoked"\|null, exists}`. |
| `owner_of_key` | `external_key` (+`network`) | Akun Concordium pemilik satu kunci CIS-8, atau null. |
| `get_metadata` | `token_id`, `key` | Satu metadata key on-chain (hex + UTF-8). |
| `get_agent_wallet` | `token_id` | Wallet pembayaran di key `agentWallet` (null kalau belum diset). |
| `verify_agent_card` | `token_id` (+`fetch=true`, `network`) | Fetch `agent_uri`, SHA-256 vs `metadata_hash` on-chain. REST: `GET /v1/verify-agent-card/{badge}`. |
| `check_badge` / `check_account_badges` | `id` (badge\|akun) / `owner_account` | Verdict lengkap badge. REST: `GET /v1/check-badge/{id}` (alias `/v1/badge-check/{id}`). |
| `get_badge_json` | `token_address` (+`network`) | Blok JSON badge untuk ditempel ke Agent Card + `registrations_entry` + `next_steps`. REST: `GET /v1/get-badge-JSON/{badge}`. |
| `list_agents` / `search_agents` / `recent_registrations` / `recent_transfers` / `agent_history` | — / `q` / `limit` / `token_id` | Discovery & feed. **Butuh indexer.** `recent_registrations` ✅ dicoba live (5 registrasi terbaru testnet, token 1563–1567). |

### 1b. Builder (butuh wallet untuk sign+submit; TIDAK dicoba — belum ada wallet)

| Tool | Parameter wajib | Catatan |
|---|---|---|
| `build_agent_card` | `name`, `description`, `agent_uri`, `owner_account` (+`skills[]`, `provider`, `agent_wallet`, `token_id`, `version`, `documentation_url`, `external_reference`) | Hasil: JSON kartu kanonik + SHA-256. Pre-mint: `token_id` null → badge berisi `"tokenAddress": null` + `verifyUrl` keyed on owner account (aliran **two-pass**, lihat §2). |
| `build_register` | `network`, `sender` (+`agent_uri`, `metadata_hash_hex` pola `^[0-9a-fA-F]{64}$`, `external_reference`, `initial_metadata[]`) | Mint NFT agent. ⚠️ Varian external_reference `Cis10` saat ini **ditolak** di testnet — pakai `Cis8`. |
| `build_cis8_canonical_bytes` | `network`, `concordium_account`, `external_namespace`, `external_key_namespace`, `external_key_type`, `external_public_key_hex`, `proof_scheme` | Off-chain murni. `proof_scheme: "ethereum-personal-sign"`, namespace `eip155:133`, key type `secp256k1-uncompressed`. |
| `build_cis8_register` | `external_key{namespace,key_type,public_key_hex}`, `proof{scheme, signature_hex}`, `sender`, `network` | Butuh signature dari langkah canonical bytes dulu. |
| `build_agent_badge` | `network`, `owner_account` (+`card_json` **atau** `card_url`, `token_id`, `agent_wallet`) | Tambah/upgrade badge di kartu **yang sudah ada** tanpa mengubah field lain; kembalikan kartu gabungan + SHA-256. |
| `build_set_agent_uri` | `network`, `token_id` (+`agent_uri`, `metadata_hash_hex`, `sender`) | Pin hash/URL kartu baru. REST: `GET /v1/build-set-agent-uri/{badge}?metadata_hash_hex=…&agent_uri=…&sender=…`. |
| `build_set_agent_wallet` + `set_agent_wallet_canonical_bytes` | `token_id`, `new_wallet`, `deadline_unix_ms`, `signature_hex`, `sender` | Set wallet pembayaran; butuh signature ed25519 atas 162-byte canonical message. |
| `build_revoke` / `build_transfer` / `build_update_operator` / `build_set_metadata` / `build_set_external_reference` | `network`, `token_id`, `sender` (+field masing-masing) | Operasi pasca-registrasi. Transfer juga **menghapus** `external_reference` dan mereset `agent_wallet` ke None. |
| `build_cis8_revoke` / `build_cis8_update_metadata` | `network`, `identifier`/`sender` | Cabut/ubah binding CIS-8. |
| Admin-only (jangan dipakai): `build_transfer_admin`, `build_upgrade`, `build_set_external_registries`. | | |

### 1c. Cara memanggil MCP dari shell (terverifikasi bekerja)

```bash
# tools/list — daftar 41 tool + schema lengkap
curl -s -X POST https://agent-registry-mcp.concordium.com/mcp \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'

# tools/call — contoh read-only
curl -s -X POST https://agent-registry-mcp.concordium.com/mcp \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call",
       "params":{"name":"contract_info","arguments":{"network":"testnet"}}}'

# REST (tanpa MCP client) — contoh yang sudah dicoba live
curl -s 'https://agent-registry-mcp.concordium.com/v1/badge-check/JyP9UUMcDCwgk4fy8a9dH?network=testnet'
curl -s 'https://agent-registry-mcp.concordium.com/v1/get-badge-JSON/JyP9UUMcDCwgk4fy8a9dH?network=testnet'
```

Error REST: `400` input malformed, `404` agent tidak ada, `409` agent revoked,
`429` + header `Retry-After` kalau rate-limited. Error JSON `{ "error", "message" }`.

## 2. Prosedur registrasi (eksekusi begitu wallet tersedia)

Prasyarat: **Concordium Wallet for Web** (atau Concordium Wallet) dengan identitas
**testnet (mock, tanpa KYC)** + akun terisi dari faucet (20.000 CCD/akun).
Catat: `OWNER_ACCOUNT` (Base58), dan pastikan `concordium-client` tersedia bila
memilih jalur CLI. Lakukan untuk **Seller dulu, lalu Buyer** (langkah sama, input beda).

### Langkah 1 — Generate Agent Card (MCP `build_agent_card`)

```jsonc
// Seller — tools/call build_agent_card
{
  "name": "MandateMart Seller",
  "description": "Sells on-chain address reports (balance, transaction count, last 5 transactions) built from live HSK testnet RPC data. Issues signed EIP-712 cart mandates; only trades with verified buyer agents.",
  "agent_uri": "<URL PUBLIK tempat kartu akan di-host — lihat Langkah 2>",
  "owner_account": "<OWNER_ACCOUNT>",
  "version": "1.0.0",
  "skills": [
    {"id": "report.deliver", "name": "Deliver address report", "description": "Build an address report from live RPC data and deliver it after payment.", "tags": ["a2a", "report"]},
    {"id": "mandate.issue", "name": "Issue cart mandate", "description": "Sign an EIP-712 cart mandate for a requested report.", "tags": ["eip-712", "mandate"]}
  ],
  "provider": {"organization": "Rajonjr", "url": "https://github.com/anzdex/mandatemart-verified"},
  "network": "testnet"
}
// Buyer — sama, dengan name/description/skills dari buyer-agent-card.template.json
// (report.request, mandate.sign, x402.pay) dan description buyer.
```

Simpan output JSON **persis apa adanya** + catat `sha256` yang dikembalikan tool.
Jangan reformat (spasi/newline mengubah hash).

### Langkah 2 — Host kartu + hash SHA-256

1. Host file JSON di `agent_uri` yang dipakai di Langkah 1 (rencana: GitHub raw di repo
   publik `anzdex/mandatemart-verified`, mis.
   `https://raw.githubusercontent.com/anzdex/mandatemart-verified/main/concordium/agent-cards/seller-agent-card.json`
   — buat repo dulu lewat browser bila belum ada; JANGAN pakai URL `example.invalid` di template).
2. Verifikasi byte yang diserve persis sama dengan file lokal:
   ```bash
   curl -s <agent_uri> | sha256sum   # harus == hash dari build_agent_card
   curl -s <agent_uri> | diff - <file-lokal> && echo BYTES-SAMA
   ```

### Langkah 3 — Link kunci EVM via CIS-8 (sebelum register, supaya `build_register` bisa membawa referensi Cis8)

Untuk tiap agent (Seller EVM `0xB1EB273021300e14834d7b3a210B8b3Fe8cfCa7B`,
Buyer EVM `0x8D96944c9EEB88857A8d66b59324127C83c10a3F`):

1. **Turunkan public key uncompressed** dari private key EVM (kunci ada di `.env`
   HSK — JANGAN tampilkan/print private key; hanya public key yang dicatat):
   ```js
   // node (viem sudah terpasang di gateway)
   import { privateKeyToAccount } from "viem/accounts";
   const acc = privateKeyToAccount(SELLER_PRIVATE_KEY); // dari env, jangan di-echo
   console.log(acc.publicKey); // "0x04…" 65 byte — buang prefix 0x untuk external_public_key_hex
   ```
2. **Canonical bytes** — MCP `build_cis8_canonical_bytes`:
   ```json
   {"network":"testnet","concordium_account":"<OWNER_ACCOUNT>",
    "external_namespace":"eip155:133","external_key_namespace":"eip155:133",
    "external_key_type":"secp256k1-uncompressed",
    "external_public_key_hex":"<pubkey tanpa 0x>",
    "proof_scheme":"ethereum-personal-sign"}
   ```
3. **Personal-sign** canonical bytes dengan kunci EVM (viem — `signMessage`
   sudah menerapkan prefix `\x19Ethereum Signed Message:\n<len>` + keccak256):
   ```js
   import { hexToBytes } from "viem";
   const signature = await acc.signMessage({ message: { raw: hexToBytes("0x" + canonicalBytesHex) } });
   ```
4. **Build + sign + submit** — MCP `build_cis8_register`:
   ```json
   {"network":"testnet",
    "external_key":{"namespace":"eip155:133","key_type":"secp256k1-uncompressed","public_key_hex":"<pubkey tanpa 0x>"},
    "proof":{"scheme":"ethereum-personal-sign","signature_hex":"<signature tanpa 0x>"},
    "sender":"<OWNER_ACCOUNT>"}
   ```
   Tandatangani payload `{hex, schema_json}` dengan wallet Concordium, submit ke
   CIS-8 `<12801,0>` testnet.
5. **Verifikasi binding:** MCP `owner_of_key` dengan external key yang sama →
   harus mengembalikan `OWNER_ACCOUNT`.

### Langkah 4 — Register agent (MCP `build_register`)

```json
{"network":"testnet","sender":"<OWNER_ACCOUNT>",
 "agent_uri":"<URL dari Langkah 2>",
 "metadata_hash_hex":"<sha256 dari Langkah 1>",
 "external_reference":{
   "contract_address":{"index":12801,"subindex":0},
   "kind":"Cis8",
   "key":{"namespace":"eip155:133","key_type":"secp256k1-uncompressed","public_key_hex":"<pubkey tanpa 0x>"}
 }}
```

Tandatangani payload dengan wallet, submit ke CIS-8004 `<12802,0>` testnet.
Catat dari receipt/event: **`token_id`** (angka) dan **badge** (token address Base58Check —
hitung juga via MCP `token_address` dengan `{contract_index:12802, subindex:0, token_id}`).

### Langkah 5 — Two-pass: tempel badge ke kartu, re-host, pin hash baru

(Kartu pra-mint berisi `"tokenAddress": null`; sesudah mint, badge nyata harus ditempel.)

1. `GET /v1/get-badge-JSON/{badge}?network=testnet` → ambil `extension` +
   `registrations_entry` + `next_steps`.
2. Masukkan `extension` ke `capabilities.extensions` kartu (ganti entri badge lama
   bila ada, **hapus blok top-level `concordium` bila ada**), tambahkan
   `registrations_entry` ke array top-level `registrations`. Atau pakai MCP
   `build_agent_badge` (`card_json`/`card_url` + `owner_account` + `token_id`)
   yang melakukan merge ini otomatis + mengembalikan SHA-256 baru.
3. Re-host kartu di `agent_uri` yang sama (atau URL berversi baru), lalu
   `curl -s <agent_uri> | sha256sum` untuk hash baru.
4. Pin hash baru: MCP `build_set_agent_uri`
   (`token_id`, `metadata_hash_hex` baru, `agent_uri` bila berubah, `sender`) →
   sign + submit. (REST: `GET /v1/build-set-agent-uri/{badge}?metadata_hash_hex=…&agent_uri=…&sender=…`.)
5. Bila memakai URL baru, kirim `agent_uri` + `metadata_hash_hex` dalam SATU transaksi
   supaya tidak ada jendela kartu-vs-hash tidak cocok.

### Langkah 6 — Verifikasi badge (harus semua ✅)

```bash
curl -s 'https://agent-registry-mcp.concordium.com/v1/badge-check/<BADGE>?network=testnet'
# Harus: badge_valid: true, status: Active, hash_matches_on_chain: true,
#         badge_well_formed: true, extension_conformant: true,
#         verification_present: true, issues: []
curl -s 'https://agent-registry-mcp.concordium.com/v1/verify-agent-card/<BADGE>?network=testnet'
# Harus: sha256 hasil fetch == on_chain_hash_hex
```

Simpan hasil JSON kedua badge (seller + buyer) sebagai bukti di
`concordium/verification/` (buat foldernya saat eksekusi) dan catat di checklist ini:
- Seller: token_id ___, badge ___, owner ___, verifyUrl ___
- Buyer: token_id ___, badge ___, owner ___, verifyUrl ___

### Langkah 7 — Catat hasil untuk submission

- Badge seller + buyer → masukkan ke `README.md` + deskripsi proyek Encode Club.
- Explorer link: `https://testnet.ccdscan.io/...` (kontrak `<12802,0>`, token id).
- Perbarui `concordium/agent-cards/*.template.json` → file final
  `seller-agent-card.json` / `buyer-agent-card.json` (output `build_agent_card` +
  badge, BUKAN template).

## 3. Modul badge-check di gateway (SELESAI)

- **File baru:** `gateway/src/badgeCheck.ts` — `createBadgeChecker()` /
  `verifyBadge(badgeOrAccount)` / `resolveBadgeEnforcement()` /
  `badgeCheckerOptionsFromEnv()` / `normalizeBadgeId()` /
  `interpretBadgeCheckBody()` / `defaultBadgeChecker()`.
  Memanggil `GET {base}/v1/badge-check/{badge|account}?network=testnet` dengan
  fetch bawaan Node (tanpa dependensi baru), timeout default 8 dtk
  (`AbortSignal.timeout`), cache in-memory default 60 dtk, tidak pernah throw
  untuk kegagalan jaringan (verdict `"unknown"`).
- **Env:** `CCD_BADGE_ENFORCEMENT` = `off` (default) | `warn` | `enforce`;
  `CCD_BADGE_CHECK_URL`, `CCD_BADGE_CHECK_NETWORK` (default `testnet`),
  `CCD_BADGE_CHECK_TIMEOUT_MS`, `CCD_BADGE_CHECK_CACHE_TTL_MS`.
  Mode `off` = tidak ada panggilan jaringan sama sekali (alur HSK tidak berubah).
- **Verdict:** `verified` | `not-verified` | `unknown` | `disabled`.
  HTTP 404 (tidak ada agent) → `not-verified`; 5xx / timeout / non-JSON → `unknown`.
  Input akun → `verified` bila SATU badge milik akun itu valid.
  Badge bentuk CAIP-19 (`ccd:…/cis-2:…`) dinormalisasi ke short form.
- **Test baru:** `gateway/test/badge-check.test.mjs` — 15 test (mock fetch),
  mencakup off/warn/enforce, 404/500/timeout, cache + expiry, bentuk akun,
  normalisasi CAIP-19, parsing env.
- **Hasil:** `npm run build` (tsc) bersih; `npm test` → **20/20 lolos**
  (15 baru + 5 lama: mandates, policy, hsp). Tidak ada `npm install`, tidak ada
  dependensi baru. `server.ts` TIDAK disentuh.

## 4. Patch plan server.ts (untuk koordinator — BELUM diterapkan)

`gateway/src/server.ts` sengaja tidak diedit (milik worker lain). Sisipkan pre-trade
badge check di titik-titik berikut, SETELAH `badgeCheck.ts` siap dan kedua badge
terdaftar (§2 Langkah 6):

### 4a. Import + instansiasi (sekali, di atas `createGatewayServer`)

- **Baris ~15–47** (blok import): tambah
  `import { defaultBadgeChecker, type BadgeChecker } from "./badgeCheck.js";`
- **Di dalam `createGatewayServer(cfg)`**, setelah baris ~74 (`const hsp = …`):
  ```ts
  const badgeChecker = defaultBadgeChecker(); // env CCD_BADGE_ENFORCEMENT, default off
  ```

### 4b. Titik sisip 1 — `POST /a2a/message/send`, method `offer.request` (WAJIB)

- **Lokasi:** `gateway/src/server.ts` baris **239–243** — di dalam
  `if (body.method === "offer.request") {`, tepat SETELAH validasi alamat
  baris 242 (`if (!isAddress(buyerAddr)) return rpcErr(-32602, …)`) dan
  SEBELUM baris 243 (`const offer = await seller.createOffer(…)`).
- **Input badge buyer:** `body.params?.badge` (string; dikirim buyer di params
  JSON-RPC — tambahkan ke kontrak A2A: `params: { buyer, service, badge? }`).
- **Logika:**
  ```ts
  if (badgeChecker.enforcement !== "off" && typeof body.params?.badge === "string") {
    const check = await badgeChecker.verifyBadge(body.params.badge);
    if (badgeChecker.enforcement === "enforce" && check.verdict !== "verified") {
      return rpcErr(-32001, `buyer badge not verified: ${check.verdict}`);
    }
    // mode "warn": lanjutkan, tapi catat check.verdict di log + sertakan di rpcOk result
  }
  // mode "off": lewati — perilaku lama tidak berubah
  ```
- **Alasan titik ini:** satu-satunya gerbang sebelum seller menandatangani cart
  mandate; menolak di sini mencegah offer ke buyer tak terverifikasi.

### 4c. Titik sisip 2 — `POST /api/buy` (opsional, pertahanan lapis-2)

- **Lokasi:** baris **270–277** — setelah validasi `address` (baris 272–275) dan
  SEBELUM baris 277 (`const purchase = await buyer.buyReport(address);`).
- **Input badge buyer:** `body.badge` (tambah field opsional di body JSON).
- Logika sama seperti 4b; bila `enforce` + verdict ≠ `verified` → `400`
  `{ error: "buyer badge not verified", verdict }`. Bila tidak ada badge di body,
  lewati (buyer internal memakai akun lokal yang badge-nya sudah diketahui —
  cek `buyer` badge dari config saat itu, bukan dari body).

### 4d. Titik sisip 3 — `GET /api/x402/report` (opsional)

- **Lokasi:** baris **318+** — setelah verifikasi signature pembayaran
  (`verifyPaymentAuthorization`, sebelum `gateway.settle(...)`).
- **Input badge buyer:** header `X-BADGE` atau query `?badge=` (pilih satu saat
  implementasi; header lebih bersih). Tolak 402 bila `enforce` + tidak verified.
- Prioritas paling rendah: x402 sudah membuktikan kendali atas kunci EVM payer;
  badge check di sini hanya menambah bukti identitas Concordium.

### 4e. Titik sisip 4 — `GET /api/agent-card` (presentasi, bukan enforcement)

- **Lokasi:** baris **205–208** (`sendJson(res, 200, seller.agentCard(…))`).
- Setelah seller + buyer terdaftar, ganti `seller.agentCard()` (di
  `gateway/src/agents.ts` baris 106) agar menyajikan kartu hasil `build_agent_card`
  + badge extension dari file `concordium/agent-cards/seller-agent-card.json`
  (bukan template), supaya A2A discovery menyebarkan badge yang bisa diverifikasi.

### 4f. Catatan implementasi patch

- Badge seller/buyer (short form) + owner account disimpan di config/env
  (`CCD_SELLER_BADGE`, `CCD_BUYER_BADGE`) saat Langkah 6 selesai — JANGAN hardcode.
- `verifyBadge` sudah di-cache 60 dtk + timeout 8 dtk, jadi tidak ada panggilan
  berantai per request; kegagalan jaringan → verdict `unknown` → di mode `enforce`
  ditolak, di mode `warn` hanya dicatat (fail-closed untuk enforce, fail-open untuk warn).
- Test patch: tambah 1 test integrasi di `gateway/test/` yang memanggil
  `/a2a/message/send` dengan badge mock (stub `fetch` global) — bukan bagian tugas ini.

## 5. Yang masih menunggu wallet

1. **Wallet Concordium testnet** (identitas mock + faucet 20.000 CCD) — sedang
   diusahakan main agent via browser. Tanpa ini: Langkah 1–6 §2 tidak bisa jalan
   (butuh `OWNER_ACCOUNT` + tanda tangan).
2. **Repo publik `anzdex/mandatemart-verified`** (untuk hosting kartu) — buat lewat
   browser; jangan buat via konektor GitHub (tidak bisa create repo).
3. **Public key uncompressed EVM** seller/buyer — diturunkan dari private key HSK
   saat eksekusi §2 Langkah 3 (kunci TIDAK ada di workspace ini; jangan baca repo HSK).
4. **CIS-8 binding + registrasi seller & buyer** (§2 Langkah 3–6) + simpan bukti
   JSON ke `concordium/verification/`.
5. **Terapkan patch plan §4** setelah badge terdaftar; lalu ubah
   `CCD_BADGE_ENFORCEMENT=warn` → `enforce` setelah demo E2E badge-check lolos.

## 6. Dokumen & link yang dipakai

- How-to: https://docs.concordium.com/en/mainnet/how-to/integrations/agent-registry.html
- MCP service ref: https://docs.concordium.com/en/mainnet/technical-reference/agent-registry/mcp-service.html
- Agent Registry ref: https://docs.concordium.com/en/mainnet/technical-reference/agent-registry/index.html
- Badge ref: https://docs.concordium.com/en/mainnet/technical-reference/agent-registry/concordium-badge.html
- MCP server: https://agent-registry-mcp.concordium.com/mcp · REST: https://agent-registry-mcp.concordium.com/v1/badge-check/{badge|account} · OpenAPI: https://agent-registry-mcp.concordium.com/openapi.json
- Indexer: https://agent-registry-indexer.concordium.com/
- CIS-8004 ref: https://docs.concordium.com/en/mainnet/technical-reference/agent-registry/cis-8004.html (ditautkan dari how-to)
- CIS-8 ref: https://docs.concordium.com/en/mainnet/technical-reference/agent-registry/cis-8.html (ditautkan dari how-to)
