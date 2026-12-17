import { ethers } from 'ethers';

export function hasMetaMask() {
  return typeof window !== 'undefined' && !!window.ethereum;
}

export async function getBrowserProvider() {
  if (!hasMetaMask()) {
    throw new Error('MetaMask 未安装');
  }
  return new ethers.BrowserProvider(window.ethereum);
}

export async function requestAccounts() {
  const provider = await getBrowserProvider();
  await provider.send('eth_requestAccounts', []);
  return provider.send('eth_accounts', []);
}

export async function getConnectedAccounts() {
  const provider = await getBrowserProvider();
  return provider.send('eth_accounts', []);
}

export async function getMetaMaskNetwork() {
  const provider = await getBrowserProvider();
  const network = await provider.getNetwork();
  return {
    chainId: Number(network.chainId),
    name: network.name,
  };
}

export async function getMetaMaskSigner() {
  const provider = await getBrowserProvider();
  return provider.getSigner();
}

export async function getMetaMaskBalance(address) {
  const provider = await getBrowserProvider();
  const balance = await provider.getBalance(address);
  return ethers.formatEther(balance);
}

/**
 * 对 userOpHash 做 EIP-191 签名（personal_sign）。
 * 合约侧使用 hashMessage(userOpHash) 作为公开输入，二者一致。
 */
export async function signUserOpHash(userOpHash, preferredAccount) {
  if (!hasMetaMask()) {
    throw new Error('请先安装 MetaMask 浏览器钱包');
  }
  const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
  if (!accounts?.length) {
    throw new Error('MetaMask 未连接任何账户');
  }
  const lower = (preferredAccount || '').toLowerCase();
  const account = accounts.find(item => item.toLowerCase() === lower) || accounts[0];
  const signature = await window.ethereum.request({
    method: 'personal_sign',
    params: [userOpHash, account],
  });
  return { signature, account };
}

export async function switchOrAddChain({ chainId, chainName, rpcUrl, nativeCurrency }) {
  if (!hasMetaMask()) {
    throw new Error('MetaMask 未安装');
  }
  const hexChainId = ethers.toBeHex(Number(chainId));
  try {
    await window.ethereum.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: hexChainId }],
    });
  } catch (error) {
    if (error?.code !== 4902) {
      throw error;
    }
    await window.ethereum.request({
      method: 'wallet_addEthereumChain',
      params: [{
        chainId: hexChainId,
        chainName,
        rpcUrls: [rpcUrl],
        nativeCurrency,
      }],
    });
  }
}

export async function sendContractTx({ to, data, value = 0n }) {
  const signer = await getMetaMaskSigner();
  const tx = await signer.sendTransaction({ to, data, value });
  const receipt = await tx.wait();
  return { hash: tx.hash, receipt };
}

export async function sendNativeTx({ to, value, gasPriceGwei }) {
  const signer = await getMetaMaskSigner();
  const tx = {
    to,
    value: ethers.parseEther(value || '0'),
  };
  if (gasPriceGwei) {
    tx.gasPrice = ethers.parseUnits(String(gasPriceGwei), 'gwei');
  }
  const response = await signer.sendTransaction(tx);
  const receipt = await response.wait();
  return {
    hash: response.hash,
    receipt,
  };
}
