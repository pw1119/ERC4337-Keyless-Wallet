// SPDX-License-Identifier: GPL-3.0
pragma solidity ^0.8.12;

import "@account-abstraction/contracts/interfaces/IEntryPoint.sol";
import "@account-abstraction/contracts/samples/VerifyingPaymaster.sol";

contract AnonAAPaymaster is VerifyingPaymaster {
    constructor(
        IEntryPoint _entryPoint,
        address _verifyingSigner
    ) VerifyingPaymaster(_entryPoint, _verifyingSigner) {}
}
