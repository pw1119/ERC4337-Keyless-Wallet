import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from './contexts/AuthContext';
import Layout from './components/Layout';
import Login from './pages/Login';
import Register from './pages/Register';
import Dashboard from './pages/Dashboard';
import Wallet from './pages/Wallet';
import SendTx from './pages/SendTx';
import Recovery from './pages/Recovery';
import Inheritance from './pages/Inheritance';
import ZkProof from './pages/ZkProof';
import Security from './pages/Security';
import Settings from './pages/Settings';
import BlockchainInfo from './pages/BlockchainInfo';
import ERC4337Demo from './pages/ERC4337Demo';

function ProtectedRoute({ children, module }) {
  const { user, loading, hasPermission } = useAuth();

  if (loading) {
    return (
      <div className="flex items-center justify-center h-screen bg-primary">
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-accent border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-slate-400">加载中...</p>
        </div>
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;
  if (module && !hasPermission(module)) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="text-center glass-card p-10">
          <span className="material-icons-outlined text-5xl text-red-400 mb-4">block</span>
          <h2 className="text-xl font-bold mb-2">权限不足</h2>
          <p className="text-slate-400 text-sm">当前角色 [{user.role}] 无权访问此模块</p>
        </div>
      </div>
    );
  }

  return children;
}

export default function App() {
  const { user } = useAuth();

  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <Login />} />
      <Route path="/register" element={user ? <Navigate to="/" replace /> : <Register />} />

      <Route path="/" element={
        <ProtectedRoute>
          <Layout />
        </ProtectedRoute>
      }>
        <Route index element={<Dashboard />} />
        <Route path="wallet" element={<ProtectedRoute module="wallet"><Wallet /></ProtectedRoute>} />
        <Route path="send" element={<ProtectedRoute module="send"><SendTx /></ProtectedRoute>} />
        <Route path="recovery" element={<ProtectedRoute module="recovery"><Recovery /></ProtectedRoute>} />
        <Route path="inheritance" element={<ProtectedRoute module="inheritance"><Inheritance /></ProtectedRoute>} />
        <Route path="zkproof" element={<ProtectedRoute module="zkproof"><ZkProof /></ProtectedRoute>} />
        <Route path="security" element={<ProtectedRoute module="security"><Security /></ProtectedRoute>} />
        <Route path="settings" element={<ProtectedRoute module="settings"><Settings /></ProtectedRoute>} />
        <Route path="blockchain" element={<ProtectedRoute module="blockchain"><BlockchainInfo /></ProtectedRoute>} />
        <Route path="erc4337" element={<ProtectedRoute module="erc4337"><ERC4337Demo /></ProtectedRoute>} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
