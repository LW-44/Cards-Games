import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export const config = {
  port: parseInt(process.env.PORT || '3001', 10),
  jwtSecret: process.env.JWT_SECRET || 'dev-secret-change-me',
  jwtExpiresIn: '7d',
  clientOrigin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  dbType: (process.env.DB_TYPE || 'sqlite') as 'sqlite' | 'postgres',
  sqlitePath: process.env.SQLITE_PATH || './data/blackjack.db',
  databaseUrl: process.env.DATABASE_URL || '',
  adminEmail: process.env.ADMIN_EMAIL || 'admin@blackjack.com',
  adminPassword: process.env.ADMIN_PASSWORD || 'admin123456',
  // 游戏配置
  deckCount: 6, // 使用 6 副牌洗牌
  penetration: 0.25, // 剩余低于 25% 时重新洗牌
  maxBet: 100000,
  minBet: 10,
  turnTimeoutMs: 30000, // 单回合超时（毫秒）
  betTimeoutMs: 30000, // 下注超时
  insuranceTimeoutMs: 15000, // 保险超时
  startingChips: 1000, // 新用户赠送筹码
  dailyBonus: 500, // 每日登录赠送
  maxPlayers: 6, // 每桌最大玩家数
  // 管理员密码充值
  grantPassword: process.env.GRANT_PASSWORD || '341144', // 密码充值/成为管理员密码
  grantChips: 1000, // 每次充值筹码数
  reliefChips: 500, // 每次救济筹码数
};
