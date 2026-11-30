// MandateMart Gateway entry point.
import { loadConfig } from "./config.js";
import { createGatewayServer } from "./server.js";

const cfg = loadConfig();
const server = createGatewayServer(cfg);
server.listen(cfg.port, () => {
  console.log(`MandateMart Gateway listening on http://localhost:${cfg.port}`);
  console.log(`  chain ${cfg.chainId} rpc ${cfg.rpcUrl}`);
  console.log(`  MockUSDC ${cfg.mockUsdcAddress || "(not deployed yet)"}`);
  console.log(`  MandateReceipt ${cfg.receiptAddress || "(not deployed yet)"}`);
});
