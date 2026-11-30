// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "forge-std/Test.sol";
import "../src/MockUSDC.sol";

contract MockUSDCTest is Test {
    MockUSDC token;
    uint256 buyerKey = 0xB0B;
    uint256 sellerKey = 0x5E11;
    address buyer;
    address seller;

    bytes32 constant PERMIT_TYPEHASH =
        keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");
    bytes32 constant TRANSFER_WITH_AUTHORIZATION_TYPEHASH = keccak256(
        "TransferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
    );
    bytes32 constant CANCEL_AUTHORIZATION_TYPEHASH =
        keccak256("CancelAuthorization(address authorizer,bytes32 nonce)");

    function setUp() public {
        vm.warp(1_700_000_000); // realistic timestamp so validAfter math never underflows
        token = new MockUSDC();
        buyer = vm.addr(buyerKey);
        seller = vm.addr(sellerKey);
        token.mint(buyer, 1_000_000_000); // 1000 mUSDC (6 decimals)
    }

    function _domainSeparator() internal view returns (bytes32) {
        return token.DOMAIN_SEPARATOR();
    }

    function _sign(uint256 key, bytes32 digest) internal pure returns (uint8 v, bytes32 r, bytes32 s) {
        (v, r, s) = vm.sign(key, digest);
    }

    function testMintAndTransfer() public {
        assertEq(token.balanceOf(buyer), 1_000_000_000);
        vm.prank(buyer);
        token.transfer(seller, 100_000_000);
        assertEq(token.balanceOf(seller), 100_000_000);
        assertEq(token.balanceOf(buyer), 900_000_000);
    }

    function testPermit() public {
        uint256 value = 50_000_000;
        uint256 deadline = block.timestamp + 3600;
        bytes32 structHash = keccak256(
            abi.encode(PERMIT_TYPEHASH, buyer, seller, value, token.nonces(buyer), deadline)
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", _domainSeparator(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = _sign(buyerKey, digest);
        token.permit(buyer, seller, value, deadline, v, r, s);
        assertEq(token.allowance(buyer, seller), value);
        assertEq(token.nonces(buyer), 1);
    }

    function testPermitWrongSignerReverts() public {
        uint256 deadline = block.timestamp + 3600;
        bytes32 structHash = keccak256(
            abi.encode(PERMIT_TYPEHASH, buyer, seller, 1, token.nonces(buyer), deadline)
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", _domainSeparator(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = _sign(sellerKey, digest); // seller signs for buyer
        vm.expectRevert("invalid permit signature");
        token.permit(buyer, seller, 1, deadline, v, r, s);
    }

    function _authDigest(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce
    ) internal view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(
                TRANSFER_WITH_AUTHORIZATION_TYPEHASH,
                from,
                to,
                value,
                validAfter,
                validBefore,
                nonce
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", _domainSeparator(), structHash));
    }

    function testTransferWithAuthorization() public {
        bytes32 nonce = keccak256("nonce-1");
        uint256 validAfter = block.timestamp - 1;
        uint256 validBefore = block.timestamp + 600;
        bytes32 digest = _authDigest(buyer, seller, 100_000, validAfter, validBefore, nonce);
        (uint8 v, bytes32 r, bytes32 s) = _sign(buyerKey, digest);
        // anyone (relayer) may submit
        token.transferWithAuthorization(buyer, seller, 100_000, validAfter, validBefore, nonce, v, r, s);
        assertEq(token.balanceOf(seller), 100_000);
        assertTrue(token.authorizationState(buyer, nonce));
    }

    function testTransferWithAuthorizationReplayReverts() public {
        bytes32 nonce = keccak256("nonce-1");
        uint256 validAfter = block.timestamp - 1;
        uint256 validBefore = block.timestamp + 600;
        bytes32 digest = _authDigest(buyer, seller, 100_000, validAfter, validBefore, nonce);
        (uint8 v, bytes32 r, bytes32 s) = _sign(buyerKey, digest);
        token.transferWithAuthorization(buyer, seller, 100_000, validAfter, validBefore, nonce, v, r, s);
        vm.expectRevert("authorization already used");
        token.transferWithAuthorization(buyer, seller, 100_000, validAfter, validBefore, nonce, v, r, s);
    }

    function testTransferWithAuthorizationExpiredReverts() public {
        bytes32 nonce = keccak256("nonce-2");
        uint256 validAfter = block.timestamp - 100;
        uint256 validBefore = block.timestamp - 1; // already expired
        bytes32 digest = _authDigest(buyer, seller, 100_000, validAfter, validBefore, nonce);
        (uint8 v, bytes32 r, bytes32 s) = _sign(buyerKey, digest);
        vm.expectRevert("authorization expired");
        token.transferWithAuthorization(buyer, seller, 100_000, validAfter, validBefore, nonce, v, r, s);
    }

    function testTransferWithAuthorizationWrongSignerReverts() public {
        bytes32 nonce = keccak256("nonce-3");
        uint256 validAfter = block.timestamp - 1;
        uint256 validBefore = block.timestamp + 600;
        bytes32 digest = _authDigest(buyer, seller, 100_000, validAfter, validBefore, nonce);
        (uint8 v, bytes32 r, bytes32 s) = _sign(sellerKey, digest); // seller signs buyer's auth
        vm.expectRevert("invalid authorization signature");
        token.transferWithAuthorization(buyer, seller, 100_000, validAfter, validBefore, nonce, v, r, s);
    }

    // Public so tests can call it externally (vm.expectRevert only tracks external calls).
    function attemptAuth(bytes32 nonce, uint256 validAfter, uint256 validBefore) public {
        bytes32 d = _authDigest(buyer, seller, 100_000, validAfter, validBefore, nonce);
        (uint8 v, bytes32 r, bytes32 s) = _sign(buyerKey, d);
        token.transferWithAuthorization(buyer, seller, 100_000, validAfter, validBefore, nonce, v, r, s);
    }

    function testCancelAuthorization() public {
        bytes32 nonce = keccak256("nonce-4");
        bytes32 structHash = keccak256(
            abi.encode(CANCEL_AUTHORIZATION_TYPEHASH, buyer, nonce)
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", _domainSeparator(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = _sign(buyerKey, digest);
        token.cancelAuthorization(buyer, nonce, v, r, s);
        assertTrue(token.authorizationState(buyer, nonce));
        // using the cancelled nonce now fails
        vm.expectRevert("authorization already used");
        this.attemptAuth(nonce, block.timestamp - 1, block.timestamp + 600);
    }

    function testReceiveWithAuthorization() public {
        bytes32 nonce = keccak256("nonce-5");
        uint256 validAfter = block.timestamp - 1;
        uint256 validBefore = block.timestamp + 600;
        bytes32 structHash = keccak256(
            abi.encode(
                token.RECEIVE_WITH_AUTHORIZATION_TYPEHASH(),
                buyer,
                seller,
                100_000,
                validAfter,
                validBefore,
                nonce
            )
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", _domainSeparator(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = _sign(buyerKey, digest);
        vm.prank(seller); // caller must be payee
        token.receiveWithAuthorization(buyer, seller, 100_000, validAfter, validBefore, nonce, v, r, s);
        assertEq(token.balanceOf(seller), 100_000);
    }
}
