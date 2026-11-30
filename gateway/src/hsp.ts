// HSP (HashKey Settlement Platform) Merchant Gateway adapter — env-gated.
//
// REALITY (see RESEARCH.md §4.3): HSP is NOT self-serve. Server credentials
// (app_key / app_secret) + HSP_API_BASE come from an email to
// hsp_hackathon@hashkey.com, and the public docs/SDK links do not resolve.
// Until those credentials exist, the adapter runs in LOCAL mode: the gateway
// executes the identical mandate scheme on-chain itself, and every surface
// (API + UI) labels this honestly as "HSP QA: pending credentials".
// When credentials arrive, set HSP_API_BASE + HSP_APP_KEY + HSP_APP_SECRET
// and the adapter switches to LIVE mode for a real HSP QA payment.
import type { CartMandate } from "./mandates.js";

export type HspMode = "local" | "live";

export interface HspStatus {
  mode: HspMode;
  label: string;
  apiBase: string | null;
  hasCredentials: boolean;
}

export class HspAdapter {
  readonly mode: HspMode;
  private readonly apiBase: string;
  private readonly appKey: string;
  private readonly appSecret: string;

  constructor(apiBase: string, appKey: string, appSecret: string) {
    this.apiBase = apiBase.replace(/\/$/, "");
    this.appKey = appKey;
    this.appSecret = appSecret;
    this.mode = apiBase && appKey && appSecret ? "live" : "local";
  }

  status(): HspStatus {
    return {
      mode: this.mode,
      label:
        this.mode === "live"
          ? "HSP QA: live"
          : "HSP QA: pending credentials (local mode — identical mandate scheme, executed on-chain by the gateway)",
      apiBase: this.apiBase || null,
      hasCredentials: this.mode === "live",
    };
  }

  /** Query a payment by cart_mandate_id / flow_id (HSP shape, per SplitSettl). */
  async queryPayment(cartMandateId: string): Promise<unknown> {
    if (this.mode === "local") {
      return {
        mode: "local",
        cart_mandate_id: cartMandateId,
        note: "No HSP credentials — status is tracked locally by the gateway. See /api/mandate/:cartId.",
      };
    }
    const res = await fetch(
      `${this.apiBase}/api/payment/query?cart_mandate_id=${encodeURIComponent(cartMandateId)}`,
      {
        headers: {
          "X-App-Key": this.appKey,
          "X-App-Secret": this.appSecret,
        },
      },
    );
    if (!res.ok) throw new Error(`HSP query failed: ${res.status}`);
    return res.json();
  }

  /**
   * Submit a signed Payment Mandate to the HSP Merchant Gateway for
   * verification + execution. Only used in LIVE mode. The exact request
   * shape follows the documented HSP flow (cart_mandate_id + signed
   * EIP-712 payment mandate); it has NOT been verified against the live
   * gateway because the docs are unreachable without credentials.
   */
  async executeViaHsp(cart: CartMandate, paymentSignature: string): Promise<unknown> {
    if (this.mode === "local") {
      throw new Error("HSP adapter is in local mode — no credentials configured");
    }
    const res = await fetch(`${this.apiBase}/api/payment/execute`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-App-Key": this.appKey,
        "X-App-Secret": this.appSecret,
      },
      body: JSON.stringify({
        cart_mandate_id: cart.cartId,
        payment_mandate: {
          from: cart.buyer,
          to: cart.seller,
          value: cart.price.toString(),
          signature: paymentSignature,
        },
      }),
    });
    if (!res.ok) throw new Error(`HSP execute failed: ${res.status}`);
    return res.json();
  }
}
