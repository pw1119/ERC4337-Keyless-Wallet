import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import toast from 'react-hot-toast';
import { blockchainAPI, bundlerAPI } from '../services/api';
import {
  hasMetaMask,
  requestAccounts,
  getConnectedAccounts,
  getMetaMaskNetwork,
  getMetaMaskBalance,
  switchOrAddChain,
  sendNativeTx,
} from '../services/metamask';

const BlockchainContext = createContext(null);
const DEFAULT_APP_CHAIN_ID = Number(import.meta.env.VITE_APP_CHAIN_ID || import.meta.env.VITE_CHAIN_ID || 887766);
const DEFAULT_APP_RPC_URL = import.meta.env.VITE_APP_RPC_URL || import.meta.env.VITE_ETH_RPC_URL || 'http://127.0.0.1:8545';

export function useBlockchain() {
  return useContext(BlockchainContext);
}

export function BlockchainProvider({ children }) {
  const [network, setNetwork] = useState(null);
  const [blockNumber, setBlockNumber] = useState(0);
  const [gasPrice, setGasPrice] = useState(null);
  const [loading, setLoading] = useState(true);
  const [connected, setConnected] = useState(false);
  const [walletInstalled, setWalletInstalled] = useState(false);
  const [walletAccount, setWalletAccount] = useState('');
  const [walletBalance, setWalletBalance] = useState('0');
  const [walletChainId, setWalletChainId] = useState(0);
  const [walletConnecting, setWalletConnecting] = useState(false);

  // Fetch network info on mount
  const refreshNetwork = useCallback(async () => {
    try {
      const res = await blockchainAPI.getNetwork();
      setNetwork({ ...res.data.network, rpcUrl: res.data.rpcUrl || DEFAULT_APP_RPC_URL });
      setBlockNumber(res.data.blockNumber);
      setGasPrice(res.data.gasPrice);
      setConnected(!res.data.offline);
    } catch (err) {
      setConnected(false);
      toast.error(err?.friendlyMessage || err?.message || '加载链网络状态失败');
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshWallet = useCallback(async () => {
    try {
      const installed = hasMetaMask();
      setWalletInstalled(installed);
      if (!installed) {
        setWalletAccount('');
        setWalletBalance('0');
        setWalletChainId(0);
        return;
      }

      const accounts = await getConnectedAccounts();
      const walletNetwork = await getMetaMaskNetwork();
      setWalletChainId(walletNetwork.chainId);

      if (accounts?.length) {
        setWalletAccount(accounts[0]);
        const balance = await getMetaMaskBalance(accounts[0]);
        setWalletBalance(balance);
      } else {
        setWalletAccount('');
        setWalletBalance('0');
      }
    } catch (err) {
      setWalletAccount('');
      setWalletBalance('0');
      toast.error(err?.message || '刷新 MetaMask 钱包状态失败');
    }
  }, []);

  const connectMetaMask = useCallback(async () => {
    setWalletConnecting(true);
    try {
      const accounts = await requestAccounts();
      const primary = accounts?.[0] || '';
      setWalletAccount(primary);
      if (primary) {
        const balance = await getMetaMaskBalance(primary);
        setWalletBalance(balance);
      }
      const walletNetwork = await getMetaMaskNetwork();
      setWalletChainId(walletNetwork.chainId);
      return primary;
    } finally {
      setWalletConnecting(false);
    }
  }, []);

  const disconnectMetaMask = useCallback(() => {
    setWalletAccount('');
    setWalletBalance('0');
  }, []);

  const switchToAppChain = useCallback(async () => {
    if (!network?.chainId) {
      await refreshNetwork();
    }
    const targetChainId = network?.chainId || DEFAULT_APP_CHAIN_ID;
    const rpcUrl = network?.rpcUrl || DEFAULT_APP_RPC_URL;
    await switchOrAddChain({
      chainId: targetChainId,
      chainName: `AnonAA Geth ${targetChainId}`,
      rpcUrl,
      nativeCurrency: {
        name: 'Ether',
        symbol: 'ETH',
        decimals: 18,
      },
    });
    await refreshWallet();
  }, [network, refreshNetwork, refreshWallet]);

  const sendNativeTransaction = useCallback(async ({ to, amount, gasLevel }) => {
    const levelMap = {
      slow: gasPrice?.gasPrice ? Number(gasPrice.gasPrice) * 0.9 : undefined,
      standard: gasPrice?.gasPrice ? Number(gasPrice.gasPrice) : undefined,
      fast: gasPrice?.gasPrice ? Number(gasPrice.gasPrice) * 1.15 : undefined,
    };
    const result = await sendNativeTx({
      to,
      value: amount,
      gasPriceGwei: levelMap[gasLevel],
    });
    await refreshWallet();
    await refreshNetwork();
    return result;
  }, [gasPrice, refreshNetwork, refreshWallet]);

  useEffect(() => {
    refreshNetwork();
    const interval = setInterval(refreshNetwork, 30000);
    return () => clearInterval(interval);
  }, [refreshNetwork]);

  useEffect(() => {
    refreshWallet();
    if (typeof window === 'undefined' || !window.ethereum) {
      return undefined;
    }

    const handleAccountsChanged = (accounts) => {
      const primary = accounts?.[0] || '';
      setWalletAccount(primary);
      if (!primary) {
        setWalletBalance('0');
        return;
      }
      getMetaMaskBalance(primary).then(setWalletBalance).catch((err) => {
        setWalletBalance('0');
        toast.error(err?.message || '获取 MetaMask 余额失败');
      });
    };

    const handleChainChanged = () => {
      refreshWallet();
      refreshNetwork();
    };

    window.ethereum.on('accountsChanged', handleAccountsChanged);
    window.ethereum.on('chainChanged', handleChainChanged);

    return () => {
      window.ethereum.removeListener('accountsChanged', handleAccountsChanged);
      window.ethereum.removeListener('chainChanged', handleChainChanged);
    };
  }, [refreshNetwork, refreshWallet]);

  // Get balance for an address
  const getBalance = useCallback(async (address) => {
    try {
      const res = await blockchainAPI.getBalance(address);
      return res.data.balance;
    } catch {
      return '0';
    }
  }, []);

  // Get on-chain smart account state
  const getAccountState = useCallback(async (address) => {
    try {
      const res = await blockchainAPI.getAccount(address);
      return res.data;
    } catch {
      return null;
    }
  }, []);

  // Build a UserOp via backend
  const buildUserOp = useCallback(async (sender, callData, initCode) => {
    try {
      const res = await bundlerAPI.buildUserOp({ sender, callData, initCode });
      return res.data.userOp;
    } catch (err) {
      toast.error(err?.friendlyMessage || err?.message || '构建 UserOperation 失败');
      return null;
    }
  }, []);

  // Encode callData for different operations
  const encodeCallData = useCallback(async (type, params) => {
    try {
      const res = await bundlerAPI.encodeCallData({ type, params });
      return res.data.callData;
    } catch (err) {
      toast.error(err?.friendlyMessage || err?.message || '编码调用数据失败');
      return null;
    }
  }, []);

  // Get recovery status from chain
  const getRecoveryStatus = useCallback(async (accountAddress, newOwnerHash) => {
    try {
      const res = await blockchainAPI.getRecoveryStatus(accountAddress, newOwnerHash);
      return res.data;
    } catch (err) {
      toast.error(err?.friendlyMessage || err?.message || '读取恢复状态失败');
      return null;
    }
  }, []);

  // Get inheritance status from chain
  const getInheritanceStatus = useCallback(async (accountAddress, count) => {
    try {
      const res = await blockchainAPI.getInheritanceStatus(accountAddress, count);
      return res.data;
    } catch (err) {
      toast.error(err?.friendlyMessage || err?.message || '读取继承状态失败');
      return null;
    }
  }, []);

  const value = {
    network,
    blockNumber,
    gasPrice,
    loading,
    connected,
    walletInstalled,
    walletAccount,
    walletBalance,
    walletChainId,
    walletConnecting,
    appChainId: network?.chainId || DEFAULT_APP_CHAIN_ID,
    appRpcUrl: network?.rpcUrl || DEFAULT_APP_RPC_URL,
    walletChainMismatch: !!network?.chainId && !!walletChainId && Number(network.chainId) !== Number(walletChainId),
    refreshNetwork,
    refreshWallet,
    connectMetaMask,
    disconnectMetaMask,
    switchToAppChain,
    sendNativeTransaction,
    getBalance,
    getAccountState,
    buildUserOp,
    encodeCallData,
    getRecoveryStatus,
    getInheritanceStatus,
  };

  return (
    <BlockchainContext.Provider value={value}>
      {children}
    </BlockchainContext.Provider>
  );
}
