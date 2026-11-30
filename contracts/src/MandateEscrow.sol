// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @title MandateEscrow — conditional hold/release/refund for agent payments
/// @notice Stretch goal (PawProof pattern). Buyer deposits mUSDC when a mandate
///         is created; funds release to the seller only when the buyer confirms
///         delivery; if the deadline passes unconfirmed, the buyer can refund.
///         The escrow never takes custody decisions itself — only the payer
///         (buyer) may release or refund. Testnet demo only.
interface IERC20 {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
}

contract MandateEscrow {
    enum Status {
        FUNDED,
        RELEASED,
        REFUNDED
    }

    struct Escrow {
        bytes32 mandateHash;
        address payer;
        address payee;
        address token;
        uint256 amount;
        uint256 deadline;
        Status status;
    }

    mapping(bytes32 => Escrow) public escrows;

    event EscrowFunded(
        bytes32 indexed mandateHash,
        address indexed payer,
        address indexed payee,
        uint256 amount,
        uint256 deadline
    );
    event EscrowReleased(bytes32 indexed mandateHash, address indexed payee, uint256 amount);
    event EscrowRefunded(bytes32 indexed mandateHash, address indexed payer, uint256 amount);

    /// @notice Fund an escrow for a mandate. Caller must have approved this contract.
    function fund(
        bytes32 mandateHash,
        address payee,
        address token,
        uint256 amount,
        uint256 deadline
    ) external {
        require(mandateHash != bytes32(0), "zero mandate");
        require(escrows[mandateHash].payer == address(0), "escrow exists");
        require(payee != address(0) && token != address(0), "zero address");
        require(amount > 0, "zero amount");
        require(deadline > block.timestamp, "deadline passed");
        require(
            IERC20(token).transferFrom(msg.sender, address(this), amount),
            "deposit failed"
        );
        escrows[mandateHash] = Escrow({
            mandateHash: mandateHash,
            payer: msg.sender,
            payee: payee,
            token: token,
            amount: amount,
            deadline: deadline,
            status: Status.FUNDED
        });
        emit EscrowFunded(mandateHash, msg.sender, payee, amount, deadline);
    }

    /// @notice Buyer confirms delivery; funds go to the seller.
    function release(bytes32 mandateHash) external {
        Escrow storage e = escrows[mandateHash];
        require(e.payer != address(0), "no escrow");
        require(msg.sender == e.payer, "only payer");
        require(e.status == Status.FUNDED, "not funded");
        e.status = Status.RELEASED;
        emit EscrowReleased(mandateHash, e.payee, e.amount);
        require(IERC20(e.token).transfer(e.payee, e.amount), "release failed");
    }

    /// @notice After the deadline, with no release, the buyer reclaims the funds.
    function refund(bytes32 mandateHash) external {
        Escrow storage e = escrows[mandateHash];
        require(e.payer != address(0), "no escrow");
        require(msg.sender == e.payer, "only payer");
        require(e.status == Status.FUNDED, "not funded");
        require(block.timestamp >= e.deadline, "deadline not reached");
        e.status = Status.REFUNDED;
        emit EscrowRefunded(mandateHash, e.payer, e.amount);
        require(IERC20(e.token).transfer(e.payer, e.amount), "refund failed");
    }
}
