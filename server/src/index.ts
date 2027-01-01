import express from 'express';
import http from 'http';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { Server } from 'socket.io';
import { config } from './config/index.js';
import { initDb, run, get, newId } from './db/db.js';
import authRouter from './routes/auth.js';
import roomsRouter from './routes/rooms.js';
import adminRouter from './routes/admin.js';
import canvasRouter from './routes/canvas.js';
import chatroomRouter, { sweepExpiredRedpacks } from './routes/chatroom.js';
import communityRouter from './routes/community.js';
import inviteRouter, { sweepExpiredInvites } from './routes/invite.js';
import walletRouter from './routes/wallet.js';
import bugboxRouter from './routes/bugbox.js';
import learningSpaceRouter, { learningSpaceRoot } from './routes/learningSpace.js';
import physicsLearnRouter from './routes/physicsLearn.js';
import { setupSocket } from './ws/socket.js';
import { roomManager } from './game/RoomManager.js';
import bcrypt from 'bcryptjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function main() {
  await initDb();
  await ensureAdmin();
  await cleanupStaleRooms();

  const app = express();
  // 开发环境放开跨域，允许局域网设备（手机/平板）通过 IP 访问
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '1mb' }));

  // 全局限流
  const limiter = rateLimit({
    windowMs: 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: '请求过于频繁，请稍后再试' },
  });
  app.use('/api', limiter);

  // 健康检查
  app.get('/health', (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

  // 路由
  app.use('/api/auth', authRouter);
  // 物理学习程序持久化（独立账号体系，免登录）——必须最先挂载，
  // 避免被后续 rooms/canvas/chatroom/invite/wallet/bugbox/learningSpace 等 router 的
  // router.use(authWithUser) 全局鉴权中间件拦截（它们无路径前缀，会匹配所有 /api/*）
  app.use('/api', physicsLearnRouter);
  app.use('/api', roomsRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api', canvasRouter);
  app.use('/api', chatroomRouter);
  app.use('/api', communityRouter);
  app.use('/api', inviteRouter);
  app.use('/api', walletRouter);
  app.use('/api', bugboxRouter);
  app.use('/api', learningSpaceRouter);

  // 静态托管学习空间文件（HTML程序/资料/题库）
  if (fs.existsSync(learningSpaceRoot)) {
    app.use('/learning-space-files', express.static(learningSpaceRoot));
  }

  // 静态托管上传的 Bug 附件图片/PDF
  const uploadDir = path.resolve(__dirname, '../../..', 'data', 'uploads');
  if (fs.existsSync(uploadDir)) {
    app.use('/uploads', express.static(uploadDir));
  }

  // 静态托管前端构建产物（生产部署时启用）
  const clientDist = path.resolve(__dirname, '../../client/dist');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    // SPA fallback：非 /api 路由都返回 index.html
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) return next();
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  // 错误处理
  app.use((err: any, req: any, res: any, next: any) => {
    console.error('Server error:', err);
    res.status(500).json({ error: '服务器内部错误' });
  });

  const server = http.createServer(app);
  const io = new Server(server, {
    cors: { origin: true, methods: ['GET', 'POST'], credentials: true },
    pingTimeout: 60000,
    pingInterval: 25000,
  });

  setupSocket(io);

  // 定时清理空闲房间
  setInterval(() => roomManager.cleanupIdle(), 60 * 1000);

  // 定时扫描过期红包并退回（每 60 秒）
  setInterval(() => { sweepExpiredRedpacks().catch((e) => console.error('红包过期扫描失败:', e)); }, 60 * 1000);

  // 定时扫描过期邀请（每 5 秒，保证 30 秒邀请能及时超时）
  setInterval(() => { sweepExpiredInvites().catch((e) => console.error('邀请过期扫描失败:', e)); }, 5 * 1000);

  server.listen(config.port, '0.0.0.0', () => {
    console.log('🐺 狼王的服务器已启动');
    console.log(`   HTTP:  http://0.0.0.0:${config.port}`);
    console.log(`   WS:    ws://0.0.0.0:${config.port}`);
    console.log(`   DB:    ${config.dbType}`);
  });
}

// 清理上次运行残留的房间记录（房间是内存态管理，重启后内存已清空，DB 残留房间应清除）
async function cleanupStaleRooms() {
  await run('DELETE FROM rooms');
}

async function ensureAdmin() {
  const exist = await get('SELECT id FROM users WHERE email = ? OR username = ?', [config.adminEmail, 'admin']);
  if (!exist) {
    const hash = await bcrypt.hash(config.adminPassword, 10);
    await run(
      'INSERT INTO users (id, username, nickname, email, password_hash, avatar, role, chips, is_guest) VALUES (?,?,?,?,?,?,?,?,0)',
      [newId('a_'), 'admin', '管理员', config.adminEmail, hash, '', 'admin', 99999999]
    );
    console.log(`✅ 已创建管理员账号: ${config.adminEmail} / ${config.adminPassword}`);
  }
}

main().catch((e) => {
  console.error('启动失败:', e);
  process.exit(1);
});
