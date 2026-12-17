// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.12;

contract ModuleBase {
    modifier onlySelf() {
        require(msg.sender == address(this), "ONLY_SELF");
        _;
    }

    function changeOwner(bytes32 _newOwner) internal virtual {}

    function _owner() internal view virtual returns (bytes32) {}
}
