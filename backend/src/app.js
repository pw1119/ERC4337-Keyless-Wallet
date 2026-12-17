const express = require('express');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');
require('dotenv').config();

const app = express();
const server = http.createServer(app);

// Socket.IO for real-time updates
const io = new Server(server, {
  cors: { origin: process.env.FRONTEND_URL || 'http://localhost:5174', credentials: true }
});

// Middleware
app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:5174',
  credentials: true
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Request logging
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  next();
});

// Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/dashboard', require('./routes/dashboard'));
app.use('/api/wallets', require('./routes/wallet'));
app.use('/api/transactions', require('./routes/transaction'));
app.use('/api/recovery', require('./routes/recovery'));
app.use('/api/inheritance', require('./routes/inheritance'));
app.use('/api/proofs', require('./routes/proof'));
app.use('/api/security', require('./routes/security'));
app.use('/api/settings', require('./routes/settings'));
app.use('/api/blockchain', require('./routes/blockchain'));
app.use('/api/bundler', require('./routes/bundler'));
app.use('/api/paymaster', require('./routes/paymaster'));
app.use('/api/zk', require('./routes/zk'));
app.use('/api/zkp', require('./routes/zk'));

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString(), version: '1.0.0' });
});

// Role permissions info
app.get('/api/permissions', (req, res) => {
  res.json({
    code: 200,
    data: {
      owner: {
        label: '所有者 (Owner)',
        description: '智能账户所有者，拥有全部权限',
        modules: ['dashboard', 'wallet', 'send', 'recovery', 'inheritance', 'zkproof', 'erc4337', 'security', 'blockchain', 'settings']
      },
      guardian: {
        label: '守护者 (Guardian)',
        description: '社交恢复守护者，可批准恢复提案',
        modules: ['dashboard', 'recovery', 'zkproof', 'erc4337', 'blockchain', 'settings']
      },
      beneficiary: {
        label: '受益人 (Beneficiary)',
        description: '继承受益人，可发起和执行继承',
        modules: ['dashboard', 'inheritance', 'zkproof', 'erc4337', 'blockchain', 'settings']
      }
    }
  });
});

// Socket.IO connection
io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);

  socket.on('join_room', (userId) => {
    socket.join(`user_${userId}`);
  });

  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
  });
});

// Make io accessible in routes
app.set('io', io);

// 404
app.use((req, res) => {
  res.status(404).json({ code: 404, message: `路由不存在: ${req.method} ${req.path}` });
});

// Error handler
app.use((err, req, res, next) => {
  console.error('Server error:', err);
  res.status(500).json({ code: 500, message: '服务器内部错误' });
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
  console.log(`
  ╔══════════════════════════════════════════════╗
  ║   AnonAA Backend Server                      ║
  ║   Port: ${PORT}                                  ║
  ║   ENV: ${process.env.NODE_ENV || 'development'}                        ║
  ╚══════════════════════════════════════════════╝
  `);
  console.log(`  API: http://localhost:${PORT}/api`);
  console.log(`  Health: http://localhost:${PORT}/api/health\n`);
});

module.exports = { app, server, io };
