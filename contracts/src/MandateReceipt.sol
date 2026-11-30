// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title MandateReceipt — one on-chain receipt per paid agent task
/// @notice Written by the Mandate Gateway (relayer) after a verified EIP-3009
///         payment settles. Anyone can read; only the gateway owner records.
contract MandateReceipt {
    struct Receipt {
        uint256 id;
        address payer;
        address payee;
        address token;
        uint256 amount;
        bytes32 cartMandateHash;
        bytes32 paymentMandateHash;
        bytes32 paymentTxHash;
        uint256 timestamp;
    }

    address public owner;
    uint256 public receiptCount;
    mapping(uint256 => Receipt) public receipts;
    mapping(bytes32 => uint256) public receiptByPaymentMandate; // paymentMandateHash => id (0 = none)

    event ReceiptRecorded(
        uint256 indexed id,
        address indexed payer,
        address indexed payee,
        uint256 amount,
        bytes32 cartMandateHash,
        bytes32 paymentMandateHash,
        bytes32 paymentTxHash
    );

    modifier onlyOwner() {
        require(msg.sender == owner, "not owner");
        _;
    }

    constructor() {
        owner = msg.sender;
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "zero address");
        owner = newOwner;
    }

    /// @notice Record a receipt. paymentMandateHash must be unique (anti-duplicate).
    function recordReceipt(
        address payer,
        address payee,
        address token,
        uint256 amount,
        bytes32 cartMandateHash,
        bytes32 paymentMandateHash,
        bytes32 paymentTxHash
    ) external onlyOwner returns (uint256 id) {
        require(payer != address(0) && payee != address(0), "zero address");
        require(receiptByPaymentMandate[paymentMandateHash] == 0, "receipt exists");
        id = ++receiptCount;
        receipts[id] = Receipt({
            id: id,
            payer: payer,
            payee: payee,
            token: token,
            amount: amount,
            cartMandateHash: cartMandateHash,
            paymentMandateHash: paymentMandateHash,
            paymentTxHash: paymentTxHash,
            timestamp: block.timestamp
        });
        receiptByPaymentMandate[paymentMandateHash] = id;
        emit ReceiptRecorded(
            id,
            payer,
            payee,
            amount,
            cartMandateHash,
            paymentMandateHash,
            paymentTxHash
        );
    }

    function getReceipt(uint256 id) external view returns (Receipt memory) {
        require(id > 0 && id <= receiptCount, "no receipt");
        return receipts[id];
    }
}
