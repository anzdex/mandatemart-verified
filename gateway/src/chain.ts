// HSK Chain testnet definition for viem (OP Stack L2, chain 133).
import { defineChain } from "viem";

export const hskTestnet = defineChain({
  id: 133,
  name: "HSK Chain Testnet",
  nativeCurrency: { name: "HSK", symbol: "HSK", decimals: 18 },
  rpcUrls: {
    default: { http: ["https://testnet.hsk.xyz"] },
  },
  blockExplorers: {
    default: {
      name: "HSK Testnet Explorer",
      url: "https://testnet-explorer.hskchain.net",
    },
  },
  testnet: true,
});
