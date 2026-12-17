// SPDX-License-Identifier: MIT
pragma solidity ^0.8.12;

interface IZkVerifier {
    function verify(
        bytes calldata _proof,
        bytes32[] calldata _publicInputs
    ) external view returns (bool);
}
