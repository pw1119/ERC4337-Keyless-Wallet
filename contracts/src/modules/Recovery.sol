// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.12;

import "./ModuleBase.sol";

abstract contract RecoveryModule is ModuleBase {
    // 守护者权威按 epoch 记录：changeOwner 时 guardianEpoch 自增，
    // 旧守护者自动失效，不需要遍历 mapping。
    uint public guardianEpoch;
    mapping(bytes32 => uint) internal guardianEpochOf;

    function guardians(bytes32 _guardian) public view returns (bool) {
        return
            guardianEpoch != 0 &&
            guardianEpochOf[_guardian] == guardianEpoch;
    }

    struct Recovery {
        uint approvalCount;
        uint deadline;
        uint executionTime;
        // 同一个 newOwner 的提案轮次，用于防重复投票
        uint epoch;
        // 提案创建时的全局 recoveryEpoch，changeOwner 后旧提案失效
        uint createdEpoch;
        mapping(bytes32 => uint) votedEpoch;
    }

    mapping(bytes32 => Recovery) public recoveries;

    // changeOwner 时自增，一次性作废所有 pending recovery
    uint public recoveryEpoch;

    uint8 public recoveryThreshold;
    uint public recoveryTimelockPeriod;

    event RecoveryProposed(bytes32 indexed newOwner, uint deadline, uint epoch);
    event RecoveryApproved(bytes32 indexed newOwner, bytes32 indexed guardian, uint approvalCount);
    event RecoveryCancelled(bytes32 indexed newOwner, uint epoch);
    event RecoveryExecuted(bytes32 indexed newOwner, uint epoch);
    event GuardiansCleared(uint epoch);

    function initializeRecovery(
        bytes32[] memory _guardians,
        uint8 _threshold
    ) internal {
        require(_guardians.length >= _threshold, "INVALID_GUARDIAN_NUMBER");
        require(_threshold > 0, "INVALID_THRESHOLD");
        guardianEpoch = 1;
        recoveryEpoch = 1;
        _setGuardian(_guardians);
        _setThreshold(_threshold);
        _setRecoveryTimelockPeriod(1 days);
    }

    function _setGuardian(bytes32[] memory _guardians) internal {
        for (uint i; i < _guardians.length; i++) {
            guardianEpochOf[_guardians[i]] = guardianEpoch;
        }
    }

    function setGuardian(bytes32[] memory _guardians) public onlySelf {
        _setGuardian(_guardians);
    }

    function removeGuardian(bytes32[] memory _guardians) external onlySelf {
        for (uint i; i < _guardians.length; i++) {
            guardianEpochOf[_guardians[i]] = 0;
        }
    }

    /// @dev 由 Account.changeOwner 调用：旧 Owner 的守护者全部失效。
    function _clearGuardians() internal {
        guardianEpoch += 1;
        emit GuardiansCleared(guardianEpoch);
    }

    /// @dev 由 Account.changeOwner 调用：所有待处理恢复提案失效。
    function _invalidateRecoveries() internal {
        recoveryEpoch += 1;
    }

    function _setThreshold(uint8 _threshold) internal {
        require(_threshold > 0, "INVALID_THRESHOLD");
        recoveryThreshold = _threshold;
    }

    function setThreshold(uint8 _threshold) public onlySelf {
        _setThreshold(_threshold);
    }

    function _setRecoveryTimelockPeriod(uint _timelockPeriod) internal {
        recoveryTimelockPeriod = _timelockPeriod;
    }

    function setRecoveryTimelockPeriod(uint _timelockPeriod) public onlySelf {
        _setRecoveryTimelockPeriod(_timelockPeriod);
    }

    /**
     * 发起恢复提案。onlySelf：只能通过 Owner / Guardian 的 UserOperation 调用。
     */
    function proposeRecovery(bytes32 _newOwner, uint _deadline) public onlySelf {
        require(_newOwner != _owner(), "INVALID_NEW_OWNER");
        require(_newOwner != bytes32(0), "INVALID_BYTES");
        require(_deadline > block.timestamp, "INVALID_DEADLINE");

        Recovery storage recovery = recoveries[_newOwner];
        recovery.approvalCount = 0;
        recovery.deadline = _deadline;
        recovery.executionTime = 0;
        recovery.epoch += 1;
        recovery.createdEpoch = recoveryEpoch;

        emit RecoveryProposed(_newOwner, _deadline, recovery.epoch);
    }

    function approveRecovery(
        bytes32 _newOwner,
        bytes32 _guardian
    ) public onlySelf {
        Recovery storage recovery = recoveries[_newOwner];
        require(recovery.createdEpoch == recoveryEpoch, "RECOVERY_STALE");
        require(recovery.epoch != 0, "RECOVERY_NOT_PROPOSED");
        require(
            block.timestamp < recovery.deadline,
            "Voting period is over."
        );
        require(
            recovery.votedEpoch[_guardian] != recovery.epoch,
            "DOUBLE_VOTE_NOT_ALLOWED"
        );
        require(guardians(_guardian), "INVALID_GUARDIAN");

        recovery.votedEpoch[_guardian] = recovery.epoch;
        recovery.approvalCount += 1;

        if (recovery.approvalCount >= recoveryThreshold && recovery.executionTime == 0) {
            recovery.executionTime = block.timestamp + recoveryTimelockPeriod;
        }

        emit RecoveryApproved(_newOwner, _guardian, recovery.approvalCount);
    }

    function executeRecovery(bytes32 _newOwner) public onlySelf {
        Recovery storage recovery = recoveries[_newOwner];
        require(recovery.createdEpoch == recoveryEpoch, "RECOVERY_STALE");
        require(recovery.approvalCount >= recoveryThreshold, "RECOVERY_NOT_APPROVED");
        require(recovery.executionTime != 0, "RECOVERY_NOT_PENDING");
        require(block.timestamp >= recovery.executionTime, "RECOVERY_TIMELOCK_ACTIVE");

        recovery.executionTime = 0;
        recovery.approvalCount = 0;
        recovery.deadline = 0;
        recovery.epoch += 1;

        // changeOwner 会清空旧守护者、旧受益人并作废所有 pending 提案
        changeOwner(_newOwner);
        emit RecoveryExecuted(_newOwner, recovery.epoch);
    }

    /**
     * Owner 在 Timelock 期间取消恢复，或取消一个已过期但仍占用的提案。
     */
    function cancelRecovery(bytes32 _newOwner) public onlySelf {
        Recovery storage recovery = recoveries[_newOwner];
        require(recovery.createdEpoch == recoveryEpoch, "RECOVERY_STALE");
        require(recovery.epoch != 0, "RECOVERY_NOT_PROPOSED");

        recovery.approvalCount = 0;
        recovery.executionTime = 0;
        recovery.deadline = 0;
        recovery.epoch += 1;

        emit RecoveryCancelled(_newOwner, recovery.epoch);
    }

    function getApprovalCount(bytes32 _hashedAddr) public view returns (uint) {
        return recoveries[_hashedAddr].approvalCount;
    }

    function getVoted(
        bytes32 _newOwner,
        bytes32 _approver
    ) public view returns (bool) {
        Recovery storage recovery = recoveries[_newOwner];
        return
            recovery.epoch != 0 &&
            recovery.votedEpoch[_approver] == recovery.epoch;
    }
}
