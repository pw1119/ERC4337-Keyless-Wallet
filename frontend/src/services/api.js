import axios from 'axios';
import { toast } from 'react-hot-toast';

let lastToastAt = 0;

function friendlyMessage(error) {
  if (!error.response) return '网络连接失败，请检查后端服务是否已启动';
  if (error.response.status === 401) return '登录已过期，请重新登录';
  if (error.response.status >= 500) return '服务器暂时不可用，请稍后重试';
  return error.response.data?.message || error.response.data?.errors?.[0]?.msg || error.message || '请求失败';
}

function showGlobalError(message) {
  const now = Date.now();
  if (now - lastToastAt > 1200) {
    toast.error(message);
    lastToastAt = now;
  }
}

const api = axios.create({
  baseURL: '/api',
  timeout: 15000,
  headers: { 'Content-Type': 'application/json' }
});

// Request interceptor: attach token
api.interceptors.request.use(config => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Response interceptor: handle auth errors
api.interceptors.response.use(
  response => response.data,
  error => {
    const message = friendlyMessage(error);
    const payload = typeof error.response?.data === 'object' && error.response?.data !== null ? error.response.data : error;
    payload.friendlyMessage = message;
    if (error.response?.status === 401) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      showGlobalError(message);
      window.location.href = '/login';
    } else if (!error.config?.skipGlobalErrorToast && (!error.response || error.response.status >= 500)) {
      showGlobalError(message);
    }
    return Promise.reject(payload);
  }
);

// Auth
export const authAPI = {
  login: (data) => api.post('/auth/login', data),
  register: (data) => api.post('/auth/register', data),
  getMe: () => api.get('/auth/me'),
  changePassword: (data) => api.put('/auth/password', data),
};

// Dashboard
export const dashboardAPI = {
  getData: () => api.get('/dashboard'),
};

// Wallets
export const walletAPI = {
  list: () => api.get('/wallets'),
  get: (id) => api.get(`/wallets/${id}`),
  create: (data) => api.post('/wallets', data),
  update: (id, data) => api.put(`/wallets/${id}`, data),
  prepareDeploy: (id) => api.post(`/wallets/${id}/deploy/prepare`),
  confirmDeploy: (id, data) => api.post(`/wallets/${id}/deploy/confirm`, data),
  addGuardian: (walletId, data) => api.post(`/wallets/${walletId}/guardians`, data),
  removeGuardian: (walletId, guardianId, data = {}) => api.delete(`/wallets/${walletId}/guardians/${guardianId}`, { data }),
  addBeneficiary: (walletId, data) => api.post(`/wallets/${walletId}/beneficiaries`, data),
  removeBeneficiary: (walletId, beneficiaryId, data = {}) => api.delete(`/wallets/${walletId}/beneficiaries/${beneficiaryId}`, { data }),
};

// Transactions
export const transactionAPI = {
  list: (params) => api.get('/transactions', { params }),
  get: (id) => api.get(`/transactions/${id}`),
  send: (data) => api.post('/transactions/send', data),
};

// Recovery
export const recoveryAPI = {
  getProposals: () => api.get('/recovery/proposals'),
  propose: (data) => api.post('/recovery/propose', data),
  approve: (proposalId, data = {}) => api.post(`/recovery/approve/${proposalId}`, data),
  execute: (proposalId, data = {}) => api.post(`/recovery/execute/${proposalId}`, data),
  getGuardianships: () => api.get('/recovery/guardians'),
};

// Inheritance
export const inheritanceAPI = {
  getProposals: () => api.get('/inheritance/proposals'),
  propose: (data) => api.post('/inheritance/propose', data),
  execute: (proposalId, data = {}) => api.post(`/inheritance/execute/${proposalId}`, data),
  approve: (proposalId) => api.post(`/inheritance/approve/${proposalId}`),
  reject: (proposalId, data = {}) => api.post(`/inheritance/reject/${proposalId}`, data),
  getBeneficiaryWallets: () => api.get('/inheritance/beneficiary-wallets'),
};

// Proofs
export const proofAPI = {
  list: (params) => api.get('/proofs', { params }),
  generate: (data) => api.post('/proofs/generate', data),
  stats: () => api.get('/proofs/stats'),
};

// Security
export const securityAPI = {
  getScore: () => api.get('/security/score'),
  getLogs: (params) => api.get('/security/logs', { params }),
  getThreats: () => api.get('/security/threats'),
};

// Settings
export const settingsAPI = {
  get: () => api.get('/settings'),
  update: (data) => api.put('/settings', data),
};

// Blockchain
export const blockchainAPI = {
  getNetwork: () => api.get('/blockchain/network'),
  getBalance: (address) => api.get(`/blockchain/balance/${address}`),
  getTx: (hash) => api.get(`/blockchain/tx/${hash}`),
  getAccount: (address) => api.get(`/blockchain/account/${address}`),
  predictAddress: (data) => api.post('/blockchain/account/predict', data),
  checkGuardian: (params) => api.get('/blockchain/guardian/check', { params }),
  getRecoveryStatus: (accountAddress, newOwnerHash) => api.get(`/blockchain/recovery/${accountAddress}/${newOwnerHash}`),
  getInheritanceStatus: (accountAddress, count) => api.get(`/blockchain/inheritance/${accountAddress}/${count}`),
  getUserOpEvents: (sender, fromBlock) => api.get(`/blockchain/events/${sender}`, { params: { fromBlock } }),
};

// ERC-4337 Bundler / UserOperation
export const bundlerAPI = {
  getStatus: () => api.get('/bundler/status'),
  buildUserOp: (data) => api.post('/bundler/userop/build', data),
  encodeCallData: (data) => api.post('/bundler/userop/encode', data),
  getUserOpHash: (data) => api.post('/bundler/userop/hash', data),
  simulateValidation: (userOp) => api.post('/bundler/simulate', { userOp }),
  sendUserOperation: (userOp, options = {}) => api.post('/bundler/sendUserOperation', { userOp, ...options }),
  getMempool: () => api.get('/bundler/mempool'),
  handleOps: (data = {}) => api.post('/bundler/handleOps', data),
  runMockClosedLoop: (data = {}) => api.post('/bundler/demo/mock-transfer', data),
  runSmartAccountClosedLoop: (data = {}) => api.post('/bundler/demo/smart-account-transfer', data),
  inspectSmartAccountUserOp: (data = {}) => api.post('/bundler/demo/smart-account-inspect', data),
};

// Paymaster
export const paymasterAPI = {
  getPolicy: () => api.get('/paymaster/policy'),
  getStatus: () => api.get('/paymaster/status'),
  validate: (userOp, operationType) => api.post('/paymaster/validate', { userOp, operationType }),
  sponsor: (userOp, options = {}) => api.post('/paymaster/sponsor', { userOp, ...options }),
};

// ZK Prover / Circuits
export const zkAPI = {
  getCircuits: () => api.get('/zkp/circuits'),
  getCircuit: (key) => api.get(`/zkp/circuits/${key}`),
  buildOwnershipInputs: (data) => api.post('/zkp/ownership/inputs', data),
  buildRecoveryInputs: (data) => api.post('/zkp/recovery/inputs', data),
  buildInheritanceInputs: (data) => api.post('/zkp/inheritance/inputs', data),
  commit: (addresses) => api.post('/zkp/commit', { addresses }),
  buildInputs: (circuitKey, data) => api.post(`/zkp/${circuitKey}/inputs`, data),
  encodeSignature: (data) => api.post('/zkp/signature/encode', data),
  prove: (data) => api.post('/zkp/prove', data, { timeout: 600000 }),
};

// Permissions
export const getPermissions = () => api.get('/permissions');

export default api;
