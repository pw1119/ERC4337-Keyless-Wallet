//SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.12;

import "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import "@openzeppelin/contracts/proxy/utils/UUPSUpgradeable.sol";
import "@account-abstraction/contracts/core/BaseAccount.sol";
import "../verifier/IZkVerifier.sol";

import "../modules/Inheritance.sol";
import "../modules/Recovery.sol";

contract ZkECDSAA is
    BaseAccount,
    UUPSUpgradeable,
    Initializable,
    RecoveryModule,
    InheritanceModule
{
    IZkVerifier public verifier;
    IZkVerifier public recoveryVerifier;
    IZkVerifier public inheritanceVerifier;
    bytes32 public owner;

    IEntryPoint private immutable _entryPoint;

    event ZKECDSAInitialized(
        IEntryPoint indexed entryPoint,
        bytes32 indexed owner
    );
    event ZKVerifierUpdated(uint8 indexed authType, address indexed verifier);

    modifier onlyEntryPoint() {
        require(msg.sender == address(_entryPoint), "only entrypoint");
        _;
    }

    function _onlySelf() internal view {
        require(msg.sender == address(this), "ONLY_SELF");
    }

    /// @inheritdoc BaseAccount
    function entryPoint() public view virtual override returns (IEntryPoint) {
        return _entryPoint;
    }

    // solhint-disable-next-line no-empty-blocks
    receive() external payable {}

    error PROOF_VERIFICATION_FAILED();

    constructor(address anEntryPoint) {
        _entryPoint = IEntryPoint(anEntryPoint);
    }

    function initialize(
        bytes32 _initialOwner,
        address _verifier,
        bytes32[] memory _guardians,
        uint8 _threshold,
        uint _pendingPeriod,
        bytes32 _beneficiary
    ) public initializer {
        _initialize(
            _initialOwner,
            _verifier,
            _verifier,
            _verifier,
            _guardians,
            _threshold,
            _pendingPeriod,
            _beneficiary
        );
    }

    function initializeWithVerifiers(
        bytes32 _initialOwner,
        address _ownershipVerifier,
        address _recoveryVerifier,
        address _inheritanceVerifier,
        bytes32[] memory _guardians,
        uint8 _threshold,
        uint _pendingPeriod,
        bytes32 _beneficiary
    ) public initializer {
        _initialize(
            _initialOwner,
            _ownershipVerifier,
            _recoveryVerifier,
            _inheritanceVerifier,
            _guardians,
            _threshold,
            _pendingPeriod,
            _beneficiary
        );
    }

    function _initialize(
        bytes32 _initialOwner,
        address _ownershipVerifier,
        address _recoveryVerifier,
        address _inheritanceVerifier,
        bytes32[] memory _guardians,
        uint8 _threshold,
        uint _pendingPeriod,
        bytes32 _beneficiary
    ) internal {
        owner = _initialOwner;
        verifier = IZkVerifier(_ownershipVerifier);
        recoveryVerifier = IZkVerifier(_recoveryVerifier);
        inheritanceVerifier = IZkVerifier(_inheritanceVerifier);
        initializeRecovery(_guardians, _threshold);
        initializeInheritance(_pendingPeriod, _beneficiary);
    }

    function setZKVerifier(uint8 authType, address _verifier) public {
        _onlySelf();
        require(_verifier != address(0), "INVALID_VERIFIER");
        if (authType <= 1) {
            verifier = IZkVerifier(_verifier);
        } else if (authType == 2) {
            recoveryVerifier = IZkVerifier(_verifier);
        } else if (authType == 3) {
            inheritanceVerifier = IZkVerifier(_verifier);
        } else {
            revert("INVALID_AUTH_TYPE");
        }
        emit ZKVerifierUpdated(authType, _verifier);
    }

    function setZKVerifiers(
        address ownership,
        address recovery,
        address inheritance
    ) public {
        _onlySelf();
        require(
            ownership != address(0) &&
                recovery != address(0) &&
                inheritance != address(0),
            "INVALID_VERIFIER"
        );
        verifier = IZkVerifier(ownership);
        recoveryVerifier = IZkVerifier(recovery);
        inheritanceVerifier = IZkVerifier(inheritance);
        emit ZKVerifierUpdated(1, ownership);
        emit ZKVerifierUpdated(2, recovery);
        emit ZKVerifierUpdated(3, inheritance);
    }

    /**
     * execute a transaction (called directly from owner, or by entryPoint)
     */
    function execute(
        address dest,
        uint256 value,
        bytes calldata func
    ) external onlyEntryPoint {
        _call(dest, value, func);
    }

    /**
     * execute a sequence of transactions
     */
    function executeBatch(
        address[] calldata dest,
        bytes[] calldata func
    ) external onlyEntryPoint {
        require(dest.length == func.length, "wrong array lengths");
        for (uint256 i = 0; i < dest.length; i++) {
            _call(dest[i], 0, func[i]);
        }
    }

    function _call(address target, uint256 value, bytes memory data) internal {
        (bool success, bytes memory result) = target.call{value: value}(data);
        if (!success) {
            assembly {
                revert(add(result, 32), mload(result))
            }
        }
    }

    function validateUserOp(
        UserOperation calldata userOp,
        bytes32 userOpHash,
        uint256 missingAccountFunds
    ) external override returns (uint256 validationData) {
        _requireFromEntryPoint();
        validationData = _validateSignature(userOp, userOpHash);
        _validateNonce(userOp.nonce);
        _payPrefund(missingAccountFunds);
    }

    function _validateSignature(
        UserOperation calldata userOp,
        bytes32 userOpHash
    ) internal view override returns (uint256 validationData) {
        (uint8 authType, bytes32 hashedAddr, bytes memory proof) = _decodeAuth(
            userOp.signature
        );

        checkCalldataValidity(hashedAddr, userOp.callData);
        _validateAuthType(authType, hashedAddr);

        bytes32[] memory publicInputs = _buildPublicInputs(
            authType,
            hashedAddr,
            userOpHash,
            userOp.callData
        );

        if (!_selectVerifier(authType).verify(proof, publicInputs))
            revert PROOF_VERIFICATION_FAILED();
        return 0;
    }

    function _decodeAuth(
        bytes calldata signature
    ) internal pure returns (uint8 authType, bytes32 hashedAddr, bytes memory proof) {
        uint256 authWord;
        uint256 secondWord;
        uint256 thirdWord;
        assembly {
            authWord := calldataload(signature.offset)
            secondWord := calldataload(add(signature.offset, 32))
            thirdWord := calldataload(add(signature.offset, 64))
        }
        if (thirdWord == 0x60 && authWord <= type(uint8).max) {
            (authType, hashedAddr, proof) = abi.decode(
                signature,
                (uint8, bytes32, bytes)
            );
        } else if (secondWord == 0x40) {
            (hashedAddr, proof) = abi.decode(signature, (bytes32, bytes));
            authType = 0;
        } else {
            (authType, hashedAddr, proof) = abi.decode(
                signature,
                (uint8, bytes32, bytes)
            );
        }
    }

    function _validateAuthType(uint8 authType, bytes32 hashedAddr) internal view {
        if (hashedAddr == owner) {
            require(authType <= 1, "INVALID_OWNER_AUTH");
        } else if (guardians(hashedAddr)) {
            require(authType == 2, "INVALID_GUARDIAN_AUTH");
        } else if (beneficiaries(hashedAddr)) {
            require(authType == 3, "INVALID_BENEFICIARY_AUTH");
        } else {
            revert("INVALID_AUTHORITY");
        }
    }

    function _selectVerifier(uint8 authType) internal view returns (IZkVerifier) {
        if (authType == 2) {
            return recoveryVerifier;
        }
        if (authType == 3) {
            return inheritanceVerifier;
        }
        return verifier;
    }

    function _buildPublicInputs(
        uint8 authType,
        bytes32 hashedAddr,
        bytes32 userOpHash,
        bytes calldata callData
    ) internal view returns (bytes32[] memory publicInputs) {
        if (authType == 2) {
            bytes memory moduleData = _extractSingleModuleCall(callData);
            (bytes32 newOwnerHash, bytes32 guardianHash) = _decodeRecoveryPublicInputs(moduleData);
            // approveRecovery 的 _guardian 必须就是 ZK 证明里的签名者本人，
            // 否则一个 Guardian 可以用其他 Guardian 的 hash 反复投票，单人就凑满阈值。
            if (guardianHash != bytes32(0)) {
                require(guardianHash == hashedAddr, "GUARDIAN_MISMATCH");
            }
            publicInputs = new bytes32[](34);
            publicInputs[0] = hashedAddr;
            publicInputs[1] = newOwnerHash;
            _appendUserOpHash(publicInputs, 2, userOpHash);
            return publicInputs;
        }

        if (authType == 3) {
            bytes memory moduleData = _extractSingleModuleCall(callData);
            (
                bytes32 beneficiaryHash,
                uint256 inheritanceId,
                uint256 deadline,
                uint256 operationMode,
                uint256 isRejected
            ) = _decodeInheritancePublicInputs(moduleData);
            // proposeInheritance / executeInheritance 的 _beneficiary 必须就是签名者本人。
            require(beneficiaryHash == hashedAddr, "BENEFICIARY_MISMATCH");
            publicInputs = new bytes32[](37);
            publicInputs[0] = hashedAddr;
            publicInputs[1] = bytes32(inheritanceId);
            publicInputs[2] = bytes32(deadline);
            publicInputs[3] = bytes32(operationMode);
            publicInputs[4] = bytes32(isRejected);
            _appendUserOpHash(publicInputs, 5, userOpHash);
            return publicInputs;
        }

        publicInputs = new bytes32[](33);
        publicInputs[0] = hashedAddr;
        _appendUserOpHash(publicInputs, 1, userOpHash);
    }

    function _appendUserOpHash(
        bytes32[] memory publicInputs,
        uint256 offset,
        bytes32 userOpHash
    ) internal pure {
        // 标准钱包 (eth_sign / personal_sign) 会对 userOpHash 做 EIP-191 前缀签名：
        //   keccak256("\x19Ethereum Signed Message:\n32" || userOpHash)
        // 电路验证的是签名消息 hash，因此公开输入也使用这个 messageHash。
        bytes32 messageHash = keccak256(
            abi.encodePacked("\x19Ethereum Signed Message:\n32", userOpHash)
        );
        bytes memory b = bytes.concat(messageHash);
        for (uint i = 0; i < b.length; i++) {
            publicInputs[offset + i] = bytes32(uint(uint8(b[i])));
        }
    }

    function _extractSingleModuleCall(
        bytes calldata callData
    ) internal pure returns (bytes memory moduleData) {
        bytes4 selector = bytes4(callData);
        if (selector == this.execute.selector) {
            (, , moduleData) = abi.decode(
                callData[4:],
                (address, uint256, bytes)
            );
            return moduleData;
        }
        if (selector == this.executeBatch.selector) {
            (address[] memory targets, bytes[] memory funcs) = abi.decode(
                callData[4:],
                (address[], bytes[])
            );
            require(targets.length == 1 && funcs.length == 1, "INVALID_BATCH_AUTH");
            moduleData = funcs[0];
            return moduleData;
        }
        moduleData = callData;
    }

    function _decodeRecoveryPublicInputs(
        bytes memory moduleData
    ) internal pure returns (bytes32 newOwnerHash, bytes32 guardianHash) {
        bytes4 selector = bytes4(moduleData);
        if (selector == this.proposeRecovery.selector) {
            // proposeRecovery(bytes32 _newOwner, uint _deadline)
            (newOwnerHash, ) = abi.decode(
                _sliceSelector(moduleData),
                (bytes32, uint256)
            );
            return (newOwnerHash, bytes32(0));
        }
        if (selector == this.approveRecovery.selector) {
            (newOwnerHash, guardianHash) = abi.decode(
                _sliceSelector(moduleData),
                (bytes32, bytes32)
            );
            return (newOwnerHash, guardianHash);
        }
        require(selector == this.executeRecovery.selector, "INVALID_RECOVERY_CALL");
        newOwnerHash = abi.decode(_sliceSelector(moduleData), (bytes32));
        guardianHash = bytes32(0);
    }

    function _decodeInheritancePublicInputs(
        bytes memory moduleData
    )
        internal
        view
        returns (
            bytes32 beneficiaryHash,
            uint256 inheritanceId,
            uint256 deadline,
            uint256 operationMode,
            uint256 isRejected
        )
    {
        bytes4 selector = bytes4(moduleData);
        if (selector == this.proposeInheritance.selector) {
            beneficiaryHash = abi.decode(_sliceSelector(moduleData), (bytes32));
            operationMode = 0;
            isRejected = 0;
            return (beneficiaryHash, 0, 0, operationMode, isRejected);
        }

        require(selector == this.executeInheritance.selector, "INVALID_INHERITANCE_CALL");
        (beneficiaryHash, inheritanceId) = abi.decode(
            _sliceSelector(moduleData),
            (bytes32, uint256)
        );
        Inheritance memory inheritance = inheritances[inheritanceId];
        deadline = inheritance.deadline;
        operationMode = 1;
        isRejected = inheritance.succeed ? 0 : 1;
    }

    function _sliceSelector(
        bytes memory data
    ) internal pure returns (bytes memory params) {
        require(data.length >= 4, "INVALID_CALLDATA");
        params = new bytes(data.length - 4);
        for (uint256 i = 4; i < data.length; i++) {
            params[i - 4] = data[i];
        }
    }

    function checkCalldataValidity(
        bytes32 _hashedAddr,
        bytes calldata _callData
    ) internal view returns (bool) {
        if (_hashedAddr == owner) {
            _rejectOwnerGuardianVote(_callData);
            return true;
        }

        require(
            guardians(_hashedAddr) || beneficiaries(_hashedAddr),
            "INVALID_AUTHORITY"
        );
        require(_callData.length >= 4, "INVALID_CALLDATA");

        bytes4 selector = bytes4(_callData);
        if (selector == this.execute.selector) {
            require(_callData.length >= 100, "INVALID_CALLDATA");
            (address target, , bytes memory innerData) = abi.decode(
                _callData[4:],
                (address, uint256, bytes)
            );
            require(target == address(this), "INVALID_TARGET");
            require(innerData.length >= 4, "INVALID_CALLDATA");
            return _checkModuleSelector(_hashedAddr, bytes4(innerData));
        }

        if (selector == this.executeBatch.selector) {
            require(_callData.length >= 100, "INVALID_CALLDATA");
            (address[] memory targets, bytes[] memory funcs) = abi.decode(
                _callData[4:],
                (address[], bytes[])
            );
            require(targets.length == funcs.length, "wrong array lengths");
            for (uint256 i = 0; i < targets.length; i++) {
                require(targets[i] == address(this), "INVALID_TARGET");
                require(funcs[i].length >= 4, "INVALID_CALLDATA");
                _checkModuleSelector(_hashedAddr, bytes4(funcs[i]));
            }
            return true;
        }

        return _checkModuleSelector(_hashedAddr, selector);
    }

    /**
     * @dev Owner 不能代替 Guardian 调用 approveRecovery。
     * 否则 Owner 只用自己一个身份就能把票数刷到阈值，绕过社交恢复的多签语义。
     */
    function _rejectOwnerGuardianVote(bytes calldata _callData) internal pure {
        if (_callData.length < 4) {
            return;
        }
        bytes4 selector = bytes4(_callData);
        if (selector == this.execute.selector) {
            (, , bytes memory innerData) = abi.decode(
                _callData[4:],
                (address, uint256, bytes)
            );
            if (innerData.length >= 4) {
                require(
                    bytes4(innerData) != this.approveRecovery.selector,
                    "OWNER_CANNOT_APPROVE"
                );
            }
        } else if (selector == this.executeBatch.selector) {
            (, bytes[] memory funcs) = abi.decode(
                _callData[4:],
                (address[], bytes[])
            );
            for (uint256 i = 0; i < funcs.length; i++) {
                if (funcs[i].length >= 4) {
                    require(
                        bytes4(funcs[i]) != this.approveRecovery.selector,
                        "OWNER_CANNOT_APPROVE"
                    );
                }
            }
        }
    }

    function _checkModuleSelector(
        bytes32 _hashedAddr,
        bytes4 _selector
    ) internal view returns (bool) {
        if (guardians(_hashedAddr) && _hashedAddr != owner) {
            require(
                _selector == this.proposeRecovery.selector ||
                    _selector == this.approveRecovery.selector ||
                    _selector == this.executeRecovery.selector,
                "INVALID_SELECTOR_G"
            );
        } else if (beneficiaries(_hashedAddr) && _hashedAddr != owner) {
            require(
                _selector == this.proposeInheritance.selector ||
                    _selector == this.executeInheritance.selector,
                "INVALID_SELECTOR_I"
            );
        }
        return true;
    }

    function getDeposit() public view returns (uint256) {
        return entryPoint().balanceOf(address(this));
    }

    function addDeposit() public payable {
        entryPoint().depositTo{value: msg.value}(address(this));
    }

    function withdrawDepositTo(
        address payable withdrawAddress,
        uint256 amount
    ) public {
        _onlySelf();
        entryPoint().withdrawTo(withdrawAddress, amount);
    }

    function _authorizeUpgrade(
        address newImplementation
    ) internal view override {
        (newImplementation);
        _onlySelf();
    }

    function changeOwner(bytes32 _newOwner) internal override {
        owner = _newOwner;
        // 旧 Owner 的守护者/受益人以及所有待处理提案在这里一次性作废，
        // 防止旧守护者或旧提案覆盖新 Owner。
        _clearGuardians();
        _clearBeneficiaries();
        _invalidateRecoveries();
        _invalidateInheritances();
    }

    function _owner() internal view override returns (bytes32) {
        return owner;
    }
}
