//SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.12;

import "@openzeppelin/contracts/utils/Create2.sol";
import "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import "./Account.sol";

/**
 * A sample factory contract for ZkECDSAA
 */
contract AccountFactory {
    ZkECDSAA public immutable accountImplementation;

    constructor(IEntryPoint _entryPoint) {
        accountImplementation = new ZkECDSAA(address(_entryPoint));
    }

    function createAccount(
        bytes32 _owner,
        address _verifier,
        bytes32[] memory _guardians,
        uint8 _threshold,
        uint _pendingPeriod,
        bytes32 _beneficiary,
        uint256 salt
    ) public returns (ZkECDSAA ret) {
        address addr = getAddress(
            _owner,
            _verifier,
            _guardians,
            _threshold,
            _pendingPeriod,
            _beneficiary,
            salt
        );
        uint codeSize = addr.code.length;
        if (codeSize > 0) {
            return ZkECDSAA(payable(addr));
        }
        ret = ZkECDSAA(
            payable(
                new ERC1967Proxy{salt: bytes32(salt)}(
                    address(accountImplementation),
                    abi.encodeCall(
                        ZkECDSAA.initialize,
                        (
                            _owner,
                            _verifier,
                            _guardians,
                            _threshold,
                            _pendingPeriod,
                            _beneficiary
                        )
                    )
                )
            )
        );
    }

    function createAccountWithVerifiers(
        bytes32 _owner,
        address _ownershipVerifier,
        address _recoveryVerifier,
        address _inheritanceVerifier,
        bytes32[] memory _guardians,
        uint8 _threshold,
        uint _pendingPeriod,
        bytes32 _beneficiary,
        uint256 salt
    ) public returns (ZkECDSAA ret) {
        address addr = getAddressWithVerifiers(
            _owner,
            _ownershipVerifier,
            _recoveryVerifier,
            _inheritanceVerifier,
            _guardians,
            _threshold,
            _pendingPeriod,
            _beneficiary,
            salt
        );
        uint codeSize = addr.code.length;
        if (codeSize > 0) {
            return ZkECDSAA(payable(addr));
        }
        ret = ZkECDSAA(
            payable(
                new ERC1967Proxy{salt: bytes32(salt)}(
                    address(accountImplementation),
                    abi.encodeCall(
                        ZkECDSAA.initializeWithVerifiers,
                        (
                            _owner,
                            _ownershipVerifier,
                            _recoveryVerifier,
                            _inheritanceVerifier,
                            _guardians,
                            _threshold,
                            _pendingPeriod,
                            _beneficiary
                        )
                    )
                )
            )
        );
    }

    function getAddress(
        bytes32 _owner,
        address _verifier,
        bytes32[] memory _guardians,
        uint8 _threshold,
        uint _pendingPeriod,
        bytes32 _beneficiary,
        uint256 salt
    ) public view returns (address) {
        return
            Create2.computeAddress(
                bytes32(salt),
                keccak256(
                    abi.encodePacked(
                        type(ERC1967Proxy).creationCode,
                        abi.encode(
                            address(accountImplementation),
                            abi.encodeCall(
                                ZkECDSAA.initialize,
                                (
                                    _owner,
                                    _verifier,
                                    _guardians,
                                    _threshold,
                                    _pendingPeriod,
                                    _beneficiary
                                )
                            )
                        )
                    )
                )
            );
    }

    function getAddressWithVerifiers(
        bytes32 _owner,
        address _ownershipVerifier,
        address _recoveryVerifier,
        address _inheritanceVerifier,
        bytes32[] memory _guardians,
        uint8 _threshold,
        uint _pendingPeriod,
        bytes32 _beneficiary,
        uint256 salt
    ) public view returns (address) {
        return
            Create2.computeAddress(
                bytes32(salt),
                keccak256(
                    abi.encodePacked(
                        type(ERC1967Proxy).creationCode,
                        abi.encode(
                            address(accountImplementation),
                            abi.encodeCall(
                                ZkECDSAA.initializeWithVerifiers,
                                (
                                    _owner,
                                    _ownershipVerifier,
                                    _recoveryVerifier,
                                    _inheritanceVerifier,
                                    _guardians,
                                    _threshold,
                                    _pendingPeriod,
                                    _beneficiary
                                )
                            )
                        )
                    )
                )
            );
    }
}
