// Buyer + Seller agents and the settlement step.
// Flow: offer (Cart Mandate, EIP-712, seller-signed) -> policy check ->
// Payment Mandate (EIP-3009, buyer-signed) -> relayer executes on-chain ->
// Receipt recorded on MandateReceipt -> seller delivers the report.
import {
  createPublicClient,
  createWalletClient,
  http,
  type Account,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hskTestnet } from "./chain.js";
import type { Config } from "./config.js";
import {
  cartIdFor,
  cartMandateDigest,
  paymentDigest,
  randomNonce,
  signCartMandate,
  signPaymentAuthorization,
  splitSignature,
  verifyCartMandate,
  type CartMandate,
  type PaymentAuthorization,
} from "./mandates.js";
import { checkPolicy, recordSpend, MAX_PER_DAY, MAX_PER_TX } from "./policy.js";
import { generateAddressReport, type AddressReport } from "./report.js";
import { MANDATE_RECEIPT_ABI, MOCK_USDC_ABI } from "./abi.js";

export const REPORT_PRICE = 100_000n; // 0.10 mUSDC
export const REPORT_SERVICE = "address-report";

export interface Offer {
  cart: CartMandate;
  signature: Hex;
  cartHash: Hex;
}

export interface Settlement {
  paymentTxHash: Hex;
  receiptId: bigint;
  receiptTxHash: Hex;
}

export interface Purchase {
  offer: Offer;
  payment: PaymentAuthorization;
  paymentSignature: Hex;
  paymentHash: Hex;
  settlement: Settlement;
  report: AddressReport;
  policy: { spentToday: string; maxPerDay: string };
}

export class SellerAgent {
  readonly account: Account;
  private readonly chainId: number;
  private readonly receiptAddress: Address;
  private readonly rpcUrl: string;
  private readonly explorerApiUrl: string;
  private readonly privateKey: Hex;

  constructor(cfg: Config, sellerAccount: Account, sellerPrivateKey: Hex) {
    this.account = sellerAccount;
    this.chainId = cfg.chainId;
    if (!cfg.receiptAddress) {
      throw new Error("MANDATE_RECEIPT_ADDRESS required (deploy first)");
    }
    this.receiptAddress = cfg.receiptAddress;
    this.rpcUrl = cfg.rpcUrl;
    this.explorerApiUrl = cfg.explorerApiUrl;
    this.privateKey = sellerPrivateKey;
  }

  async createOffer(buyer: Address, service: string, price: bigint): Promise<Offer> {
    const now = BigInt(Math.floor(Date.now() / 1000));
    const nonce = randomNonce();
    const cart: CartMandate = {
      seller: this.account.address,
      buyer,
      service,
      price,
      validAfter: now - 60n,
      validBefore: now + 600n,
      nonce,
      cartId: cartIdFor(service, buyer, nonce),
    };
    const signature = await signCartMandate(
      this.privateKey,
      cart,
      this.chainId,
      this.receiptAddress,
    );
    const cartHash = cartMandateDigest(cart, this.chainId, this.receiptAddress);
    return { cart, signature, cartHash };
  }

  async deliverReport(address: Address): Promise<AddressReport> {
    return generateAddressReport(address, this.rpcUrl, this.explorerApiUrl);
  }

  agentCard(baseUrl: string): Record<string, unknown> {
    // Once the seller is registered in the Concordium Agent Registry, serve
    // the registered card (build_agent_card + badge) byte-for-byte: its
    // SHA-256 is pinned on-chain as metadata_hash, so it must not be edited.
    const registeredCardPath = join(
      dirname(fileURLToPath(import.meta.url)),
      "..",
      "..",
      "concordium",
      "agent-cards",
      "seller-agent-card.json",
    );
    if (existsSync(registeredCardPath)) {
      try {
        return JSON.parse(readFileSync(registeredCardPath, "utf8")) as Record<
          string,
          unknown
        >;
      } catch {
        /* fall through to the inline card */
      }
    }
    return {
      name: "MandateMart Seller",
      description:
        "Sells on-chain address reports on HSK Chain testnet (balance, tx count, last 5 transactions) for 0.10 mUSDC, paid via AP2 mandates + EIP-3009.",
      url: baseUrl,
      version: "1.0.0",
      capabilities: ["address-report"],
      defaultInputModes: ["application/json"],
      defaultOutputModes: ["application/json"],
      skills: [
        {
          id: "address-report",
          name: "On-chain address report",
          description: "Balance, transaction count and last 5 transactions for an HSK address.",
          tags: ["hsk", "report", "on-chain"],
          examples: ["Report for 0xcFe4f9aAE2B99E6F7e3299e0702c82781046510c"],
        },
      ],
      payment: {
        accepted: ["EIP-3009 mUSDC"],
        price: REPORT_PRICE.toString(),
        currency: "mUSDC",
        chainId: this.chainId,
      },
    };
  }
}

export class Gateway {
  private readonly cfg: Config;
  private readonly mockUsdc: Address;
  private readonly receipt: Address;
  private readonly publicClient: PublicClient;
  private readonly relayer: WalletClient;
  private readonly relayerAccount: Account;

  constructor(cfg: Config) {
    this.cfg = cfg;
    if (!cfg.mockUsdcAddress || !cfg.receiptAddress) {
      throw new Error("MOCK_USDC_ADDRESS / MANDATE_RECEIPT_ADDRESS required (deploy first)");
    }
    this.mockUsdc = cfg.mockUsdcAddress;
    this.receipt = cfg.receiptAddress;
    this.publicClient = createPublicClient({
      chain: hskTestnet,
      transport: http(cfg.rpcUrl),
    });
    if (!cfg.relayerKey) throw new Error("RELAYER_PRIVATE_KEY missing");
    this.relayerAccount = privateKeyToAccount(cfg.relayerKey);
    this.relayer = createWalletClient({
      account: this.relayerAccount,
      chain: hskTestnet,
      transport: http(cfg.rpcUrl),
    });
  }

  /** Execute a buyer-signed EIP-3009 authorization, then record the receipt. */
  async settle(
    cart: CartMandate,
    cartHash: Hex,
    payment: PaymentAuthorization,
    paymentSignature: Hex,
  ): Promise<Settlement> {
    const { v, r, s } = splitSignature(paymentSignature);
    const paymentHash = paymentDigest(payment, this.cfg.chainId, this.mockUsdc);
    const paymentTxHash = await this.relayer.writeContract({
      address: this.mockUsdc,
      abi: MOCK_USDC_ABI,
      functionName: "transferWithAuthorization",
      account: this.relayerAccount,
      chain: hskTestnet,
      args: [
        payment.from,
        payment.to,
        payment.value,
        payment.validAfter,
        payment.validBefore,
        payment.nonce,
        v,
        r,
        s,
      ],
    });
    await this.publicClient.waitForTransactionReceipt({ hash: paymentTxHash });

    const receiptTxHash = await this.relayer.writeContract({
      address: this.receipt,
      abi: MANDATE_RECEIPT_ABI,
      functionName: "recordReceipt",
      account: this.relayerAccount,
      chain: hskTestnet,
      args: [
        payment.from,
        payment.to,
        this.mockUsdc,
        payment.value,
        cartHash,
        paymentHash,
        paymentTxHash,
      ],
    });
    const receiptRcpt = await this.publicClient.waitForTransactionReceipt({
      hash: receiptTxHash,
    });
    const receiptId = await this.publicClient.readContract({
      address: this.receipt,
      abi: MANDATE_RECEIPT_ABI,
      functionName: "receiptCount",
    });
    void receiptRcpt;
    return { paymentTxHash, receiptId, receiptTxHash };
  }

  async readReceipt(id: bigint) {
    return this.publicClient.readContract({
      address: this.receipt,
      abi: MANDATE_RECEIPT_ABI,
      functionName: "getReceipt",
      args: [id],
    });
  }

  async receiptCount(): Promise<bigint> {
    return this.publicClient.readContract({
      address: this.receipt,
      abi: MANDATE_RECEIPT_ABI,
      functionName: "receiptCount",
    });
  }

  async usdcBalanceOf(address: Address): Promise<bigint> {
    return this.publicClient.readContract({
      address: this.mockUsdc,
      abi: MOCK_USDC_ABI,
      functionName: "balanceOf",
      args: [address],
    });
  }
}

export class BuyerAgent {
  readonly account: Account;
  private readonly cfg: Config;
  private readonly seller: SellerAgent;
  private readonly gateway: Gateway;
  private readonly privateKey: Hex;
  private readonly receipt: Address;
  private readonly mockUsdc: Address;

  constructor(
    cfg: Config,
    buyerAccount: Account,
    buyerPrivateKey: Hex,
    seller: SellerAgent,
    gateway: Gateway,
  ) {
    this.account = buyerAccount;
    this.cfg = cfg;
    this.seller = seller;
    this.gateway = gateway;
    this.privateKey = buyerPrivateKey;
    if (!cfg.receiptAddress || !cfg.mockUsdcAddress) {
      throw new Error("MANDATE_RECEIPT_ADDRESS / MOCK_USDC_ADDRESS required");
    }
    this.receipt = cfg.receiptAddress;
    this.mockUsdc = cfg.mockUsdcAddress;
  }

  /** Full purchase flow for an address report. Throws on any policy/verification failure. */
  async buyReport(address: Address): Promise<Purchase> {
    const now = BigInt(Math.floor(Date.now() / 1000));
    const offer = await this.seller.createOffer(
      this.account.address,
      REPORT_SERVICE,
      REPORT_PRICE,
    );

    // 1. Verify the seller's Cart Mandate signature.
    const signer = await verifyCartMandate(
      offer.cart,
      offer.signature,
      this.cfg.chainId,
      this.receipt,
    );
    if (signer.toLowerCase() !== this.seller.account.address.toLowerCase()) {
      throw new Error(`cart mandate signer mismatch: ${signer}`);
    }

    // 2. Enforce spending policy.
    const policy = checkPolicy({
      service: offer.cart.service,
      price: offer.cart.price,
      seller: offer.cart.seller,
      allowedSellers: new Set([this.seller.account.address.toLowerCase()]),
      validBefore: offer.cart.validBefore,
      nowSec: now,
    });
    if (!policy.ok) throw new Error(`policy rejected: ${policy.reason}`);

    // 3. Sign the Payment Mandate (EIP-3009 authorization).
    const payment: PaymentAuthorization = {
      from: this.account.address,
      to: this.seller.account.address,
      value: offer.cart.price,
      validAfter: now - 60n,
      validBefore: now + 600n,
      nonce: randomNonce(),
    };
    const paymentSignature = await signPaymentAuthorization(
      this.privateKey,
      payment,
      this.cfg.chainId,
      this.mockUsdc,
    );
    const paymentHash = paymentDigest(payment, this.cfg.chainId, this.mockUsdc);

    // 4. Gateway verifies + executes on-chain + records receipt.
    const settlement = await this.gateway.settle(
      offer.cart,
      offer.cartHash,
      payment,
      paymentSignature,
    );

    // 5. Record the spend, then the seller delivers the report.
    const spend = recordSpend(payment.value);
    const report = await this.seller.deliverReport(address);

    return {
      offer,
      payment,
      paymentSignature,
      paymentHash,
      settlement,
      report,
      policy: { spentToday: spend.spent, maxPerDay: MAX_PER_DAY.toString() },
    };
  }
}

export { MAX_PER_DAY, MAX_PER_TX };
