// Seller service: an on-chain address report, built from REAL testnet data.
// No API key, no LLM. Reads RPC (balance + tx count) and the public
// Blockscout API (last 5 transactions). Falls back gracefully if the
// explorer API is unreachable.
import {
  createPublicClient,
  formatEther,
  http,
  type Address,
  type Hex,
} from "viem";
import { hskTestnet } from "./chain.js";

export interface TxSummary {
  hash: Hex;
  from: Address;
  to: Address | null;
  value: string; // HSK, human-readable
  blockNumber: number;
  timestamp: string;
}

export interface AddressReport {
  address: Address;
  chainId: number;
  balanceHsk: string;
  transactionCount: number;
  recentTransactions: TxSummary[];
  generatedAt: string;
  sources: { rpc: string; explorerApi: string | null };
}

export async function generateAddressReport(
  address: Address,
  rpcUrl: string,
  explorerApiUrl: string,
): Promise<AddressReport> {
  const client = createPublicClient({ chain: hskTestnet, transport: http(rpcUrl) });
  const [balance, txCount] = await Promise.all([
    client.getBalance({ address }),
    client.getTransactionCount({ address }),
  ]);

  let recent: TxSummary[] = [];
  let explorerUsed: string | null = null;
  try {
    const url =
      `${explorerApiUrl}?module=account&action=txlist&address=${address}` +
      `&page=1&offset=5&sort=desc`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    const json = (await res.json()) as {
      status: string;
      result: Array<{
        hash: string;
        from: string;
        to: string | null;
        value: string;
        blockNumber: string;
        timeStamp: string;
      }>;
    };
    if (json.status === "1" && Array.isArray(json.result)) {
      explorerUsed = url;
      recent = json.result.map((t) => ({
        hash: t.hash as Hex,
        from: t.from as Address,
        to: (t.to ?? null) as Address | null,
        value: formatEther(BigInt(t.value)),
        blockNumber: Number(t.blockNumber),
        timestamp: new Date(Number(t.timeStamp) * 1000).toISOString(),
      }));
    }
  } catch {
    // Explorer API unreachable — report still valid with on-chain reads only.
    recent = [];
  }

  return {
    address,
    chainId: 133,
    balanceHsk: formatEther(balance),
    transactionCount: txCount,
    recentTransactions: recent,
    generatedAt: new Date().toISOString(),
    sources: { rpc: rpcUrl, explorerApi: explorerUsed },
  };
}
