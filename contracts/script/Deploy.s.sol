// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "forge-std/Script.sol";
import "../src/MockUSDC.sol";
import "../src/MandateReceipt.sol";
import "../src/MandateEscrow.sol";

/// @notice Deploy MandateMart contracts to HSK testnet (chain 133).
/// @dev Run: forge script script/Deploy.s.sol --rpc-url hsk_testnet --broadcast --private-key $DEPLOYER_PRIVATE_KEY
///      Buyer address for the initial mint comes from env BUYER_ADDRESS.
contract Deploy is Script {
    function run() external {
        uint256 deployerKey = vm.envUint("DEPLOYER_PRIVATE_KEY");
        address buyer = vm.envAddress("BUYER_ADDRESS");
        vm.startBroadcast(deployerKey);

        MockUSDC usdc = new MockUSDC();
        MandateReceipt receipt = new MandateReceipt();
        MandateEscrow escrow = new MandateEscrow();

        // Seed the buyer with 1000 mUSDC (6 decimals) for demo purchases.
        usdc.mint(buyer, 1_000_000_000);

        vm.stopBroadcast();

        console.log("MockUSDC:       ", address(usdc));
        console.log("MandateReceipt: ", address(receipt));
        console.log("MandateEscrow:  ", address(escrow));
        console.log("Buyer funded:   ", buyer, "1000 mUSDC");
    }
}
