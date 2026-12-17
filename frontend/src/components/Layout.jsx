import { useEffect, useRef, useState } from 'react';
import { Outlet, useNavigate, useLocation } from 'react-router-dom';
import { io } from 'socket.io-client';
import toast from 'react-hot-toast';
import { useAuth } from '../contexts/AuthContext';
import { useBlockchain } from '../contexts/BlockchainContext';

const ROLE_META = {
  owner: { label: '所有者', dot: 'bg-emerald-400', text: 'text-emerald-300' },
  guardian: { label: '守护者', dot: 'bg-cyan-400', text: 'text-cyan-300' },
  beneficiary: { label: '受益人', dot: 'bg-violet-400', text: 'text-violet-300' },
};

const NAV_GROUPS = [
  { label: '工作台', keys: ['dashboard', 'wallet', 'send'] },
  { label: '安全与证明', keys: ['recovery', 'inheritance', 'zkproof'] },
  { label: '系统', keys: ['blockchain', 'erc4337', 'security', 'settings'] },
];

function shorten(address) {
  if (!address) return '';
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export default function Layout() {
  const { user, logout, getMenus } = useAuth();
  const [notifications, setNotifications] = useState([]);
  const [notificationCount, setNotificationCount] = useState(0);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const notificationSeq = useRef(0);
  const {
    network,
    blockNumber,
    connected,
    walletInstalled,
    walletAccount,
    walletConnecting,
    walletChainMismatch,
    connectMetaMask,
    switchToAppChain,
  } = useBlockchain();
  const navigate = useNavigate();
  const location = useLocation();
  const menus = getMenus();
  const currentPath = location.pathname === '/' ? 'dashboard' : location.pathname.slice(1);
  const roleInfo = ROLE_META[user?.role] || ROLE_META.owner;
  const pageTitle = menus.find(menu => menu.key === currentPath)?.label || '仪表盘';
  const networkLabel = network?.name === 'unknown' ? 'Geth Private' : (network?.name || 'Geth Private');

  useEffect(() => {
    if (!user?.id) return undefined;
    const socketUrl = import.meta.env.VITE_SOCKET_URL || 'http://localhost:3001';
    const socket = io(socketUrl, { withCredentials: true, transports: ['websocket', 'polling'] });
    const pushNotification = ({ event, title, message, route, payload }) => {
      const item = {
        id: `${event}-${Date.now()}-${notificationSeq.current++}`,
        event,
        title,
        message,
        route,
        payload,
        createdAt: new Date().toISOString(),
      };
      setNotifications(prev => [item, ...prev].slice(0, 20));
      setNotificationCount(count => count + 1);
      if (message) toast.success(message);
      window.dispatchEvent(new CustomEvent('anonaa:business-event', { detail: item }));
    };
    socket.emit('join_room', user.id);
    socket.on('tx_confirmed', payload => pushNotification({
      event: 'tx_confirmed',
      title: '交易已确认',
      message: `交易已确认：${payload?.txHash ? `${payload.txHash.slice(0, 10)}...${payload.txHash.slice(-6)}` : `#${payload?.id || ''}`}`,
      route: '/send',
      payload,
    }));
    socket.on('recovery_proposed', payload => pushNotification({
      event: 'recovery_proposed',
      title: '新的恢复提案',
      message: `${payload?.walletName || '钱包'} 有新的恢复提案待审批`,
      route: '/recovery',
      payload,
    }));
    socket.on('recovery_approved', payload => pushNotification({
      event: 'recovery_approved',
      title: '恢复提案已批准',
      message: `${payload?.walletName || '钱包'} 恢复进度 ${payload?.approvalCount || 0}/${payload?.threshold || 0}`,
      route: '/recovery',
      payload,
    }));
    socket.on('recovery_executed', payload => pushNotification({
      event: 'recovery_executed',
      title: '恢复已执行',
      message: `${payload?.walletName || '钱包'} 的 Owner 已更新`,
      route: '/recovery',
      payload,
    }));
    socket.on('inheritance_proposed', payload => pushNotification({
      event: 'inheritance_proposed',
      title: '新的继承提案',
      message: `${payload?.walletName || '钱包'} 有新的继承提案`,
      route: '/inheritance',
      payload,
    }));
    socket.on('inheritance_executed', payload => pushNotification({
      event: 'inheritance_executed',
      title: '继承已执行',
      message: `${payload?.walletName || '钱包'} 已完成继承执行`,
      route: '/inheritance',
      payload,
    }));
    socket.on('inheritance_rejected', payload => pushNotification({
      event: 'inheritance_rejected',
      title: '继承已拒绝',
      message: `${payload?.walletName || '钱包'} 的继承提案已被拒绝`,
      route: '/inheritance',
      payload,
    }));
    socket.on('guardian_invited', payload => pushNotification({
      event: 'guardian_invited',
      title: '守护者邀请',
      message: `${payload?.ownerName || 'Owner'} 将你添加为 ${payload?.walletName || '钱包'} 的守护者`,
      route: '/recovery',
      payload,
    }));
    socket.on('beneficiary_invited', payload => pushNotification({
      event: 'beneficiary_invited',
      title: '受益人邀请',
      message: `${payload?.ownerName || 'Owner'} 将你添加为 ${payload?.walletName || '钱包'} 的受益人`,
      route: '/inheritance',
      payload,
    }));
    return () => socket.disconnect();
  }, [user?.id]);

  const go = (key) => {
    setSidebarOpen(false);
    navigate(key === 'dashboard' ? '/' : `/${key}`);
  };

  return (
    <div className="flex h-screen overflow-hidden">
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-[272px] shrink-0 flex-col border-r border-white/[0.06] bg-secondary/95 backdrop-blur-2xl transition-transform duration-300 lg:static lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex h-20 items-center gap-3 border-b border-white/[0.06] px-5">
          <div className="relative flex h-11 w-11 items-center justify-center rounded-2xl bg-accent-gradient shadow-glow">
            <span className="material-icons-outlined text-[22px] text-white">shield</span>
            <span className="pointer-events-none absolute inset-0 rounded-2xl ring-1 ring-inset ring-white/25" />
          </div>
          <div>
            <p className="font-display text-[17px] font-semibold tracking-tight text-white">AnonAA</p>
            <p className="text-[9px] font-semibold uppercase tracking-[0.22em] text-slate-600">Privacy Wallet</p>
          </div>
          <button
            className="ml-auto rounded-lg p-1.5 text-slate-500 hover:bg-white/[0.05] hover:text-white lg:hidden"
            onClick={() => setSidebarOpen(false)}
          >
            <span className="material-icons-outlined text-[20px]">close</span>
          </button>
        </div>

        <div className="px-4 pb-2 pt-4">
          <div className="flex items-center gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-accent/20 bg-accent/10 text-[12px] font-semibold text-accent-light">
              {user?.username?.slice(0, 2).toUpperCase() || 'AA'}
            </div>
            <div className="min-w-0">
              <p className="truncate text-[13px] font-medium text-white">{user?.username}</p>
              <p className={`flex items-center gap-1.5 text-[11px] ${roleInfo.text}`}>
                <span className={`h-1 w-1 rounded-full ${roleInfo.dot}`} />
                {roleInfo.label}
              </p>
            </div>
          </div>
        </div>

        <nav className="scroll-thin flex-1 space-y-6 overflow-y-auto px-3 py-4">
          {NAV_GROUPS.map(group => {
            const items = menus.filter(menu => group.keys.includes(menu.key));
            if (items.length === 0) return null;
            return (
              <div key={group.label}>
                <p className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-600">
                  {group.label}
                </p>
                <div className="space-y-1">
                  {items.map(menu => {
                    const active = currentPath === menu.key;
                    return (
                      <button key={menu.key} onClick={() => go(menu.key)} className={`nav-item ${active ? 'active' : ''}`}>
                        <span className="material-icons-outlined shrink-0 text-[20px]">{menu.icon}</span>
                        <span className="min-w-0 flex-1 truncate whitespace-nowrap text-left">{menu.label}</span>
                        {active && <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-accent shadow-glow" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="mx-3 mb-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-600">Network</span>
            <span className="badge">
              <span className={`badge-dot ${connected ? 'bg-emerald-400' : 'bg-amber-400'}`} />
              {connected ? 'Live' : 'Offline'}
            </span>
          </div>
          <p className="mt-2 text-[13px] font-medium text-white">{networkLabel}</p>
          <div className="mt-1 flex items-center justify-between text-[11px] text-slate-600">
            <span>Chain {network?.chainId || '—'}</span>
            <span>Block {blockNumber ? blockNumber.toLocaleString() : '—'}</span>
          </div>
        </div>

        <button
          onClick={logout}
          className="mx-3 mb-4 flex items-center gap-2 rounded-xl px-3 py-2.5 text-[13px] font-medium text-slate-500 transition-colors hover:bg-rose-500/10 hover:text-rose-300"
        >
          <span className="material-icons-outlined text-[19px]">logout</span>
          退出登录
        </button>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="z-30 flex h-20 shrink-0 items-center justify-between gap-4 border-b border-white/[0.06] bg-primary/70 px-5 backdrop-blur-2xl lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button onClick={() => setSidebarOpen(true)} className="btn-icon lg:hidden" aria-label="打开菜单">
              <span className="material-icons-outlined text-[20px]">menu</span>
            </button>
            <div className="min-w-0">
              <p className="truncate text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-600">
                AnonAA / {pageTitle}
              </p>
              <h1 className="truncate font-display text-[18px] font-semibold tracking-tight text-white">
                {pageTitle}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {walletInstalled && walletChainMismatch && (
              <button className="btn-outline h-10 text-xs" onClick={switchToAppChain}>
                <span className="material-icons-outlined text-[17px]">sync</span>
                切换私链
              </button>
            )}
            <button className="btn-secondary h-10 max-w-[190px] text-xs" onClick={connectMetaMask}>
              <span className="material-icons-outlined text-[17px] text-accent-light">account_balance_wallet</span>
              <span className="truncate">
                {walletAccount ? shorten(walletAccount) : walletConnecting ? '连接中…' : '连接钱包'}
              </span>
            </button>
            <div className="relative">
              <button
                className="btn-icon relative"
                onClick={() => {
                  setNotificationsOpen(open => !open);
                  setNotificationCount(0);
                }}
                aria-label="通知"
              >
                <span className="material-icons-outlined text-[20px]">notifications</span>
                {notificationCount > 0 && (
                  <span className="absolute right-2 top-2 flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-75" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-rose-500" />
                  </span>
                )}
              </button>
              {notificationsOpen && (
                <div className="absolute right-0 top-12 z-[60] w-[340px] overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0B0E18] shadow-card">
                  <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
                    <p className="text-sm font-semibold text-white">通知</p>
                    {notifications.length > 0 && (
                      <button
                        className="text-[11px] text-slate-500 transition-colors hover:text-accent-light"
                        onClick={() => setNotifications([])}
                      >
                        清空
                      </button>
                    )}
                  </div>
                  <div className="scroll-thin max-h-[380px] overflow-y-auto p-1.5">
                    {notifications.length > 0 ? notifications.map(item => (
                      <button
                        key={item.id}
                        className="w-full rounded-xl p-3 text-left transition-colors hover:bg-white/[0.04]"
                        onClick={() => {
                          setNotificationsOpen(false);
                          if (item.route) navigate(item.route);
                        }}
                      >
                        <p className="text-[13px] font-medium text-white">{item.title}</p>
                        <p className="mt-1 text-[11px] leading-5 text-slate-500">{item.message}</p>
                        <p className="mt-1.5 text-[10px] text-slate-600">
                          {new Date(item.createdAt).toLocaleString()}
                        </p>
                      </button>
                    )) : (
                      <div className="flex flex-col items-center gap-2 py-10">
                        <span className="material-icons-outlined text-3xl text-slate-700">notifications_none</span>
                        <p className="text-xs text-slate-600">暂无通知</p>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <div className="scroll-thin flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1440px] animate-fade-in px-5 py-7 lg:px-8 lg:py-8">
            <Outlet />
          </div>
        </div>
      </main>
    </div>
  );
}
