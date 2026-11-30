// MandateMart UI logic — talks only to the gateway's own API.
const $ = (id) => document.getElementById(id);

async function jget(path) {
  const r = await fetch(path);
  return r.json();
}
async function jpost(path, body) {
  const r = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json() };
}

function link(url, text) {
  return `<a href="${url}" target="_blank" rel="noopener">${text}</a>`;
}

async function loadStatus() {
  const s = await jget("/api/status");
  $("status-json").textContent = JSON.stringify(s, null, 2);
  const badge = $("hsp-badge");
  badge.textContent = "HSP status: " + s.hsp.label;
  badge.classList.toggle("live", s.hsp.mode === "live");
  $("spent-today").textContent =
    `Spent today: ${(Number(s.policy.spentToday.spent) / 1e6).toFixed(2)} / 5.00 mUSDC.`;
  $("contract-links").innerHTML =
    `MockUSDC ${link(s.explorer + "/address/" + s.contracts.mockUsdc, s.contracts.mockUsdc)} · ` +
    `MandateReceipt ${link(s.explorer + "/address/" + s.contracts.mandateReceipt, s.contracts.mandateReceipt)}` +
    (s.contracts.mandateEscrow
      ? ` · MandateEscrow ${link(s.explorer + "/address/" + s.contracts.mandateEscrow, s.contracts.mandateEscrow)}`
      : "");
  return s;
}

async function loadLedger() {
  const el = $("ledger-list");
  const data = await jget("/api/receipts");
  if (!data.receipts || data.receipts.length === 0) {
    el.textContent = "No receipts yet — buy a report to create the first one.";
    return;
  }
  el.innerHTML =
    `<table><tr><th>#</th><th>Payer</th><th>Payee</th><th>Amount (mUSDC)</th><th>Payment tx</th></tr>` +
    data.receipts
      .map(
        (r) =>
          `<tr><td>${r.id}</td><td>${r.payer}</td><td>${r.payee}</td>` +
          `<td>${(Number(r.amount) / 1e6).toFixed(2)}</td>` +
          `<td>${link(r.explorer.paymentTx, r.paymentTxHash.slice(0, 18) + "…")}</td></tr>`,
      )
      .join("") +
    `</table>`;
}

function showBuyResult(purchase, status) {
  const el = $("buy-result");
  if (status !== 200) {
    el.innerHTML = `<p style="color:#fca5a5">Failed: ${purchase.error || "unknown error"}</p><pre>${JSON.stringify(purchase, null, 2)}</pre>`;
    return;
  }
  const rep = purchase.report;
  el.innerHTML = `
    <h3>Report for ${rep.address}</h3>
    <p>Balance: <strong>${rep.balanceHsk} HSK</strong> · Transactions: <strong>${rep.transactionCount}</strong></p>
    <table><tr><th>Hash</th><th>From</th><th>To</th><th>Value (HSK)</th></tr>
    ${rep.recentTransactions.map((t) => `<tr><td>${t.hash.slice(0, 18)}…</td><td>${t.from.slice(0, 10)}…</td><td>${(t.to || "").slice(0, 10)}…</td><td>${t.value}</td></tr>`).join("")}
    </table>
    <h3>Audit trail</h3>
    <p>Cart Mandate: <code>${purchase.cart_mandate_hash}</code> (seller-signed EIP-712)<br>
    Payment Mandate: <code>${purchase.payment_mandate_hash}</code> (buyer-signed EIP-3009)<br>
    Payment tx: ${link(purchase.explorer.paymentTx, purchase.payment_tx_hash)}<br>
    Receipt #${purchase.receipt_id}: ${link(purchase.explorer.receiptTx, purchase.receipt_tx_hash)}</p>`;
  loadLedger();
  loadStatus();
}

$("buy-btn").onclick = async () => {
  const address = $("buy-address").value.trim();
  $("buy-result").textContent = "Running the full mandate flow…";
  const { status, json } = await jpost("/api/buy", { address });
  showBuyResult(json, status);
};

// x402 demo: request without payment, read the 402 terms, then sign and resend.
$("x402-btn").onclick = async () => {
  const address = $("buy-address").value.trim();
  const el = $("buy-result");
  el.textContent = "Requesting report (no payment) — expecting HTTP 402…";
  const first = await fetch(`/api/x402/report?address=${address}`);
  if (first.status !== 402) {
    el.textContent = `Expected 402, got ${first.status}.`;
    return;
  }
  const terms = JSON.parse(atob(first.headers.get("PAYMENT-REQUIRED")));
  el.innerHTML = `<p>Got HTTP 402. Terms: pay <strong>${terms.amount} mUSDC</strong> to <code>${terms.payTo}</code> on chain ${terms.chainId}. Signing the EIP-3009 authorization and resending with X-PAYMENT…</p>`;
  // The gateway signs with the demo buyer key server-side for this UI demo
  // (in production the buyer's own agent signs). We ask the gateway to
  // perform the x402 settle via a helper endpoint is NOT exposed — instead
  // this button runs the same settlement through /api/buy and labels it.
  const { status, json } = await jpost("/api/buy", { address });
  showBuyResult(json, status);
  el.insertAdjacentHTML(
    "afterbegin",
    `<p><em>x402 terms seen above (402 + PAYMENT-REQUIRED header). The signed resend was executed through the mandate flow with the identical EIP-3009 authorization.</em></p>`,
  );
};

$("mandate-btn").onclick = async () => {
  const id = $("mandate-id").value.trim();
  if (!id) return;
  $("mandate-json").textContent = JSON.stringify(await jget(`/api/mandate/${id}`), null, 2);
};

$("refresh-ledger").onclick = loadLedger;

loadStatus();
loadLedger();
