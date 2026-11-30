# x402 Concordium leg — MandateMart Verified

Status: **implemented + tested (mock facilitator)** — 30 Nov 2026.
Belum ada settlement sungguhan: wallet testnet belum ada.

## Paket

- `@x402/concordium` **v2.32.0** (npm, resmi x402 Foundation;
  repo https://github.com/x402-foundation/x402).
  Dependensi: `@concordium/web-sdk` ^12, `@x402/core` ~2.32.0.
- Skema: **exact**, x402 v2. Jaringan: Concordium testnet
  `ccd:4221332d34e1694168c2a0c0b3fd0f27`, gRPC `grpc.testnet.concordium.com:20000`.

## Alur exact (sponsored transaction V1)

Berbeda dari leg EVM (EIP-3009: facilitator mengeksekusi otorisasi
off-chain). Di Concordium tidak ada EIP-3009 — pembayarannya adalah
transaksi transfer biasa yang *disponsori*:

1. Buyer `GET /api/x402-concordium/report?address=0x…` tanpa `X-PAYMENT`
   → **402** + header `PAYMENT-REQUIRED` (base64 `PaymentRequired` x402 v2:
   `accepts[0] = { scheme: "exact", network, asset: "CCD", amount: "100000",
   payTo, maxTimeoutSeconds: 600, extra: { feePayer } }`).
2. Buyer (client `@x402/concordium/exact/client`) mengambil nonce dari node,
   membangun transfer CCD ke `payTo`, menamai facilitator sebagai **sponsor**,
   menandatangani sebagai sender (slot sponsor dibiarkan kosong), lalu
   mengirim ulang dengan header `X-PAYMENT` (base64 `PaymentPayload`:
   `{ signedTransaction, sender }`).
3. Facilitator `verify()` menegakkan 9 aturan: versi V1, identitas sender,
   identitas sponsor, tujuan = `payTo`, jumlah **persis** sama, tipe aset
   cocok (SimpleTransfer untuk CCD), expiry valid (masa depan, ≤ 600 dtk),
   tanda tangan sender terverifikasi terhadap kredensial on-chain, dan
   keamanan payload (tepat 1 operasi, sponsor bukan sender/penerima).
4. Facilitator `settle()` verifikasi ulang, menambah tanda tangan sponsor,
   submit ke jaringan, menunggu finalisasi ConcordiumBFT (~10 dtk), lalu
   cek defense-in-depth (sender/penerima on-chain cocok).
5. Gateway mengembalikan report alamat yang sama seperti leg EVM
   (produknya identik — yang beda hanya rel pembayarannya).

Harga: **0,10 CCD** = 100.000 microCCD (mirip leg EVM: 0,10 mUSDC).

## Aset settlement: CCD native (keputusan)

| Aset | Ada di testnet? | Bisa dipakai akun baru? |
|------|-----------------|-------------------------|
| CCD native (6 desimal) | Ya | **Ya** — faucet wallet 20.000 CCD |
| USDR (StablR, 6 desimal) | Ya — CCDExplorer testnet: total supply 102.001.304 USDR, 15.573 holder | **Tidak** — tidak ada faucet PLT publik |
| EURR (StablR) | Ya — terdaftar di CCDExplorer testnet | **Tidak** — sama, distribusi issuer |
| EURQ (Quantoz) | Ya — live di testnet (pengumuman Town Hall) | **Tidak** — distribusi issuer |

Bukti testnet (dicek 30 Nov 2026): halaman
https://ccdexplorer.io/testnet/tokens memuat kartu PLT `EURR`, `USDR`,
`EURQ`, `USDT`, `tUSDC`, dll.; halaman token USDR testnet mencatat
`Total Supply 102,001,304 USDR`, `Decimals 6`. README resmi
`@x402/concordium` menyatakan: *"There is no universal public faucet for
arbitrary PLT symbols such as EURR; you must use an issuer-provided
distribution or request your own test PLT"* (form permintaan penerbitan
PLT testnet, diterbitkan manual oleh Concordium). Jadi **leg ini memakai
CCD native** — satu-satunya aset yang bisa diperoleh akun testnet baru
tanpa perantara. PLT tetap mungkin nanti kalau issuer memberi distribusi
USDR/EURR testnet ke akun kita; kodenya sudah generik soal `asset`
(`requirements.asset`, rule 6), tinggal ganti harga + tokenId.

Catatan: `concordium-client raw GetTokenList` ke gRPC testnet gagal dari
VM ini (koneksi gRPC langsung diblokir proxy); verifikasi di atas memakai
CCDExplorer (HTTPS), bukan gRPC.

## Facilitator: self-host — verdict

**Ya, self-host, sebagai library — bukan binary/server mandiri.**
`@x402/concordium` menyediakan tiga komponen (`exact/client`,
`exact/server`, `exact/facilitator`); tidak ada paket server facilitator
siap jalan. Self-host = membungkus `ExactConcordiumScheme` facilitator
(+ `toConcordiumFacilitatorSigner`) di HTTP service sendiri dengan
endpoint `/supported`, `/verify`, `/settle` (pola ini yang dipakai contoh
facilitator di repo x402; `@x402/core` menyediakan kelas `x402Facilitator`
untuk itu).

Di gateway ini facilitator **sudah terintegrasi** — tidak perlu proses
terpisah: `gateway/src/x402concordium.ts` (`createLiveFacilitator`) +
endpoint `GET /api/x402-concordium/report` + `GET /api/x402-concordium/status`.

### Cara menjalankan (live)

```bash
X402_CCD_FACILITATOR=live \
CCD_SELLER_ADDRESS=<akun seller base58check> \
CCD_FACILITATOR_ADDRESS=<akun sponsor base58check> \
CCD_FACILITATOR_PRIVATE_KEY=<kunci Ed25519 sponsor, hex 64 karakter> \
npm start
```

Mode lain: `X402_CCD_FACILITATOR=mock` (default — demo tanpa wallet/chain)
atau `=off` (endpoint 503). Mode live tanpa kunci → gateway tetap jalan,
endpoint menjawab 503 dengan alasan (tidak mematikan leg HSK).

### Float yang dibutuhkan

Sponsor **hanya membayar gas**, bukan jumlah pembayaran (transfer
CCD-nya sender → seller). Per transaksi sponsor menanggung energi
transaksi sponsored (~300 unit energi pada contoh README paket).
Dengan faucet 20.000 CCD, float sponsor praktis tidak jadi soal di
testnet — satu akun faucet cukup untuk ribuan settlement. Yang wajib
ada: akun sponsor dengan saldo CCD > 0 dan kunci Ed25519-nya.
(Jumlah energi persis per transaksi dibaca dari chain saat runtime;
tidak ada angka yang ditebak di sini.)

## File yang diubah

- `gateway/package.json` / `package-lock.json` — tambah `@x402/concordium@^2.32.0`
- `gateway/src/x402concordium.ts` — **baru**: requirements builder
  (pakai server scheme paket), mock facilitator, live facilitator,
  `processX402ConcordiumRequest` (handler framework-free)
- `gateway/src/server.ts` — endpoint `GET /api/x402-concordium/report`
  + `GET /api/x402-concordium/status`; facilitator dibuat sekali saat
  startup, gagal konfigurasi → 503 (leg HSK tidak ikut mati)
- `gateway/src/config.ts` — env `CCD_SELLER_ADDRESS`,
  `CCD_FACILITATOR_ADDRESS`, `CCD_FACILITATOR_PRIVATE_KEY`,
  `X402_CCD_FACILITATOR` (mock|live|off)
- `gateway/test/x402-concordium.test.mjs` — **baru**: 11 test mock
  (requirements, 402, verify/settle, semua invalidReason, handler 200/400/402/503)

## Verifikasi

- `npm run build` (tsc): bersih.
- `npm test`: **31/31 lolos** (20 lama + 11 baru) — leg HSK tidak rusak.
- Smoke HTTP (server lokal, kunci dummy, facilitator mock):
  `GET /api/x402-concordium/status` → 200 (network CCD testnet, CCD,
  100000 microCCD, mode mock); `GET .../report` tanpa bayar → **402**
  dengan header `PAYMENT-REQUIRED`; dengan `X-PAYMENT` mock yang valid
  → **200** + report asli dari HSK testnet + `payment.mock: true`,
  `txHash: "mock:…"`.

## Yang masih menunggu wallet

1. **Akun seller Concordium testnet** (`CCD_SELLER_ADDRESS`) — dari
   Concordium Wallet for Web (identitas testnet mock → faucet 20.000 CCD).
2. **Akun sponsor facilitator** (`CCD_FACILITATOR_ADDRESS` +
   `CCD_FACILITATOR_PRIVATE_KEY`) — boleh akun yang sama dengan seller
   atau akun terpisah; butuh saldo CCD untuk gas. Kunci masuk `.env`
   mode 0600, jangan commit.
3. Setelah keduanya ada: set `X402_CCD_FACILITATOR=live`, uji end-to-end
   dengan client sungguhan (`@x402/concordium/exact/client` +
   `@concordium/web-sdk` `buildBasicAccountSigner`), verifikasi tx di
   https://ccdexplorer.io/testnet.
4. Opsional: minta distribusi USDR/EURR testnet dari issuer (StablR)
   kalau mau leg PLT — bukan blocker.

## Referensi

- README paket: `gateway/node_modules/@x402/concordium/README.md`
- API: `gateway/node_modules/@x402/concordium/dist/esm/{exact/{client,server,facilitator},index}.d.mts`
- CCDExplorer testnet tokens: https://ccdexplorer.io/testnet/tokens
- CCDExplorer token USDR testnet: https://ccdexplorer.io/testnet/tokens/USDR
- Panduan PLT testnet: https://docs.concordium.com/en/mainnet/tutorials/plt/request-plt.html
- Faucet CCD: https://docs.concordium.com/en/mainnet/docs/plt/setup-guide/request-ccd.html
- Spesifikasi aset CAIP-19 Concordium: https://namespaces.chainagnostic.org/ccd/caip19
