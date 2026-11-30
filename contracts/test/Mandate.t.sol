// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import "../src/MandateReceipt.sol";
import "../src/MandateEscrow.sol";
import "../src/MockUSDC.sol";

contract MandateReceiptTest is Test {
    MandateReceipt receipt;
    address payer = address(0xA11CE);
    address payee = address(0xBEEF);
    address tokenAddr = address(0xC01);

    function setUp() public {
        receipt = new MandateReceipt();
    }

    function testRecordAndGet() public {
        uint256 id = receipt.recordReceipt(
            payer,
            payee,
            tokenAddr,
            100_000,
            keccak256("cart"),
            keccak256("pay"),
            keccak256("tx")
        );
        assertEq(id, 1);
        assertEq(receipt.receiptCount(), 1);
        MandateReceipt.Receipt memory r = receipt.getReceipt(1);
        assertEq(r.payer, payer);
        assertEq(r.payee, payee);
        assertEq(r.amount, 100_000);
        assertEq(r.cartMandateHash, keccak256("cart"));
        assertEq(r.paymentMandateHash, keccak256("pay"));
        assertEq(receipt.receiptByPaymentMandate(keccak256("pay")), 1);
    }

    function testDuplicatePaymentMandateReverts() public {
        receipt.recordReceipt(payer, payee, tokenAddr, 1, keccak256("c1"), keccak256("p"), keccak256("t1"));
        vm.expectRevert("receipt exists");
        receipt.recordReceipt(payer, payee, tokenAddr, 1, keccak256("c2"), keccak256("p"), keccak256("t2"));
    }

    function testOnlyOwner() public {
        vm.prank(address(0x1234));
        vm.expectRevert("not owner");
        receipt.recordReceipt(payer, payee, tokenAddr, 1, keccak256("c"), keccak256("p"), keccak256("t"));
    }
}

contract MandateEscrowTest is Test {
    MandateEscrow escrow;
    MockUSDC token;
    address payer = address(0xA11CE);
    address payee = address(0xBEEF);

    function setUp() public {
        escrow = new MandateEscrow();
        token = new MockUSDC();
        token.mint(payer, 1_000_000_000);
        vm.prank(payer);
        token.approve(address(escrow), type(uint256).max);
    }

    function testFundRelease() public {
        bytes32 m = keccak256("mandate-1");
        vm.prank(payer);
        escrow.fund(m, payee, address(token), 100_000, block.timestamp + 3600);
        assertEq(token.balanceOf(address(escrow)), 100_000);
        vm.prank(payer);
        escrow.release(m);
        assertEq(token.balanceOf(payee), 100_000);
        assertEq(token.balanceOf(address(escrow)), 0);
    }

    function testRefundAfterDeadline() public {
        bytes32 m = keccak256("mandate-2");
        vm.prank(payer);
        escrow.fund(m, payee, address(token), 100_000, block.timestamp + 100);
        vm.warp(block.timestamp + 101);
        vm.prank(payer);
        escrow.refund(m);
        assertEq(token.balanceOf(payer), 1_000_000_000);
    }

    function testRefundBeforeDeadlineReverts() public {
        bytes32 m = keccak256("mandate-3");
        vm.prank(payer);
        escrow.fund(m, payee, address(token), 100_000, block.timestamp + 3600);
        vm.prank(payer);
        vm.expectRevert("deadline not reached");
        escrow.refund(m);
    }

    function testOnlyPayerCanRelease() public {
        bytes32 m = keccak256("mandate-4");
        vm.prank(payer);
        escrow.fund(m, payee, address(token), 100_000, block.timestamp + 3600);
        vm.prank(payee);
        vm.expectRevert("only payer");
        escrow.release(m);
    }

    function testDoubleFundReverts() public {
        bytes32 m = keccak256("mandate-5");
        vm.prank(payer);
        escrow.fund(m, payee, address(token), 100_000, block.timestamp + 3600);
        vm.prank(payer);
        vm.expectRevert("escrow exists");
        escrow.fund(m, payee, address(token), 100_000, block.timestamp + 3600);
    }
}
