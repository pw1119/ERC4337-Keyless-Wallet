// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.12;

import "./ModuleBase.sol";

abstract contract InheritanceModule is ModuleBase {
    uint public pendingPeriod;

    // 受益人权威按 epoch 记录：changeOwner 时 beneficiaryEpoch 自增，
    // 旧受益人自动失效，不需要遍历 mapping。
    uint public beneficiaryEpoch;
    mapping(bytes32 => uint) internal beneficiaryEpochOf;

    function beneficiaries(bytes32 _beneficiary) public view returns (bool) {
        return
            beneficiaryEpoch != 0 &&
            beneficiaryEpochOf[_beneficiary] == beneficiaryEpoch;
    }

    // changeOwner 时自增，一次性作废所有 pending inheritance
    uint public inheritanceEpoch;

    struct Inheritance {
        bytes32 beneficiary;
        bool succeed;
        uint deadline;
        uint createdEpoch;
    }

    mapping(uint => Inheritance) public inheritances;
    uint public inheritanceCount;

    event InheritanceProposed(uint indexed inheritanceId, bytes32 indexed beneficiary, uint deadline);
    event InheritanceExecuted(uint indexed inheritanceId, bytes32 indexed beneficiary);
    event InheritanceRejected(uint indexed inheritanceId);
    event InheritanceApproved(uint indexed inheritanceId, bytes32 indexed beneficiary);
    event BeneficiaryRemoved(bytes32 indexed beneficiary);
    event BeneficiariesCleared(uint epoch);

    function initializeInheritance(
        uint _pendingPeriod,
        bytes32 _beneficiary
    ) internal {
        beneficiaryEpoch = 1;
        inheritanceEpoch = 1;
        _setPendingPeriod(_pendingPeriod);
        _setBeneficiary(_beneficiary);
    }

    function _setPendingPeriod(uint _pendingPeriod) internal {
        pendingPeriod = _pendingPeriod;
    }

    function setPendingPeriod(uint _pendingPeriod) public onlySelf {
        _setPendingPeriod(_pendingPeriod);
    }

    function _setBeneficiary(bytes32 _beneficiary) internal {
        beneficiaryEpochOf[_beneficiary] = beneficiaryEpoch;
    }

    function setBeneficiary(bytes32 _beneficiary) public onlySelf {
        _setBeneficiary(_beneficiary);
    }

    function removeBeneficiary(bytes32 _beneficiary) public onlySelf {
        beneficiaryEpochOf[_beneficiary] = 0;
        emit BeneficiaryRemoved(_beneficiary);
    }

    /// @dev 由 Account.changeOwner 调用：旧 Owner 的受益人全部失效。
    function _clearBeneficiaries() internal {
        beneficiaryEpoch += 1;
        emit BeneficiariesCleared(beneficiaryEpoch);
    }

    /// @dev 由 Account.changeOwner 调用：所有待处理继承提案失效。
    function _invalidateInheritances() internal {
        inheritanceEpoch += 1;
    }

    function proposeInheritance(bytes32 _beneficiary) public onlySelf returns (uint) {
        require(_beneficiary != bytes32(0), "INVALID_BENEFICIARY_LENGTH");
        require(_beneficiary != _owner(), "INVALID_BENEFICIARY");
        require(beneficiaries(_beneficiary), "NON_REGISTERED_BENEFICIARY");

        uint newInheritanceCount = inheritanceCount + 1;
        inheritanceCount = newInheritanceCount;

        Inheritance storage inheritance = inheritances[newInheritanceCount];
        inheritance.beneficiary = _beneficiary;
        inheritance.succeed = true;
        inheritance.deadline = block.timestamp + pendingPeriod;
        inheritance.createdEpoch = inheritanceEpoch;

        emit InheritanceProposed(newInheritanceCount, _beneficiary, inheritance.deadline);
        return newInheritanceCount;
    }

    /**
     * 等待期结束后，由受益人本人执行继承。
     * changeOwner 会清空旧受益人并作废其它 pending 继承提案。
     */
    function executeInheritance(
        bytes32 _beneficiary,
        uint _inheritanceCount
    ) public onlySelf {
        Inheritance storage inheritance = inheritances[_inheritanceCount];
        require(inheritance.createdEpoch == inheritanceEpoch, "INHERITANCE_STALE");
        require(inheritance.succeed, "INVALID_ACTION");
        require(_beneficiary == inheritance.beneficiary, "INVALID_BENEFICIARY");
        require(inheritance.deadline <= block.timestamp, "INHERITANCE_NOT_READY");

        bytes32 newOwner = inheritance.beneficiary;
        inheritance.succeed = false;
        changeOwner(newOwner);

        emit InheritanceExecuted(_inheritanceCount, newOwner);
    }

    /**
     * Owner 在等待期内主动提前把所有权交给受益人。
     */
    function approveInheritance(uint _inheritanceCount) public onlySelf {
        require(
            _inheritanceCount != 0 && _inheritanceCount <= inheritanceCount,
            "INVALID_COUNT"
        );
        Inheritance storage inheritance = inheritances[_inheritanceCount];
        require(inheritance.createdEpoch == inheritanceEpoch, "INHERITANCE_STALE");
        require(inheritance.succeed, "INVALID_ACTION");
        require(block.timestamp < inheritance.deadline, "PENDING_PERIOD_OVER");

        bytes32 newOwner = inheritance.beneficiary;
        inheritance.succeed = false;
        changeOwner(newOwner);

        emit InheritanceApproved(_inheritanceCount, newOwner);
    }

    /**
     * Owner 在等待期内拒绝继承。
     */
    function rejectInheritance(uint _inheritanceCount) public onlySelf {
        require(
            _inheritanceCount != 0 && _inheritanceCount <= inheritanceCount,
            "INVALID_COUNT"
        );
        Inheritance storage inheritance = inheritances[_inheritanceCount];
        require(inheritance.createdEpoch == inheritanceEpoch, "INHERITANCE_STALE");
        require(inheritance.succeed, "INVALID_ACTION");
        require(block.timestamp < inheritance.deadline, "PENDING_PERIOD_OVER");

        inheritance.succeed = false;
        emit InheritanceRejected(_inheritanceCount);
    }

    function getBeneficiary(uint _count) public view returns (bytes32) {
        return inheritances[_count].beneficiary;
    }
}
