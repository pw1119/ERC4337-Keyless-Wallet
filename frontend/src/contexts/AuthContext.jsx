import { createContext, useContext, useState, useEffect } from 'react';
import { authAPI } from '../services/api';

const AuthContext = createContext(null);

// Role-based menu configuration
const ROLE_MENUS = {
  owner: [
    { key: 'dashboard', label: '仪表盘', icon: 'dashboard' },
    { key: 'wallet', label: '钱包管理', icon: 'account_balance_wallet' },
    { key: 'send', label: '发送交易', icon: 'send' },
    { key: 'recovery', label: '社交恢复', icon: 'group' },
    { key: 'inheritance', label: '隐私继承', icon: 'volunteer_activism' },
    { key: 'zkproof', label: 'ZK 证明中心', icon: 'verified_user' },
    { key: 'erc4337', label: 'ERC-4337 演示', icon: 'hub' },
    { key: 'security', label: '安全中心', icon: 'security' },
    { key: 'blockchain', label: '区块链', icon: 'link' },
    { key: 'settings', label: '系统设置', icon: 'settings' },
  ],
  guardian: [
    { key: 'dashboard', label: '仪表盘', icon: 'dashboard' },
    { key: 'recovery', label: '恢复审批', icon: 'group' },
    { key: 'zkproof', label: 'ZK 证明', icon: 'verified_user' },
    { key: 'erc4337', label: 'ERC-4337 演示', icon: 'hub' },
    { key: 'blockchain', label: '区块链', icon: 'link' },
    { key: 'settings', label: '系统设置', icon: 'settings' },
  ],
  beneficiary: [
    { key: 'dashboard', label: '仪表盘', icon: 'dashboard' },
    { key: 'inheritance', label: '继承管理', icon: 'volunteer_activism' },
    { key: 'zkproof', label: 'ZK 证明', icon: 'verified_user' },
    { key: 'erc4337', label: 'ERC-4337 演示', icon: 'hub' },
    { key: 'blockchain', label: '区块链', icon: 'link' },
    { key: 'settings', label: '系统设置', icon: 'settings' },
  ],
};

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = localStorage.getItem('token');
    const savedUser = localStorage.getItem('user');
    if (token && savedUser) {
      setUser(JSON.parse(savedUser));
      // Verify token is still valid
      authAPI.getMe().then(res => {
        setUser(res.data.user);
      }).catch(() => {
        logout();
      }).finally(() => setLoading(false));
    } else {
      setLoading(false);
    }
  }, []);

  const login = async (email, password) => {
    const res = await authAPI.login({ email, password });
    const { token, user: userData } = res.data;
    localStorage.setItem('token', token);
    localStorage.setItem('user', JSON.stringify(userData));
    setUser(userData);
    return userData;
  };

  const register = async (data) => {
    const res = await authAPI.register(data);
    const { token, user: userData } = res.data;
    localStorage.setItem('token', token);
    localStorage.setItem('user', JSON.stringify(userData));
    setUser(userData);
    return userData;
  };

  const logout = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    setUser(null);
  };

  const refreshUser = async () => {
    const res = await authAPI.getMe();
    setUser(res.data.user);
    localStorage.setItem('user', JSON.stringify(res.data.user));
    return res.data.user;
  };

  const getMenus = () => {
    if (!user) return [];
    return ROLE_MENUS[user.role] || [];
  };

  const hasPermission = (module) => {
    if (!user) return false;
    const menus = ROLE_MENUS[user.role] || [];
    return menus.some(m => m.key === module);
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout, getMenus, hasPermission, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
