import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config/index.js';
import { get } from '../db/db.js';

export interface AuthUser {
  id: string;
  username: string;
  nickname: string;
  avatar: string;
  role: string;
  isGuest: boolean;
  isBanned: boolean;
  chips: number;
}

// 扩展 Express Request 类型
declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function signToken(user: AuthUser): string {
  return jwt.sign(
    { id: user.id, username: user.username, role: user.role },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn as any }
  );
}

export function authRequired(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: '未登录' });
  }
  const token = header.slice(7);
  try {
    const payload = jwt.verify(token, config.jwtSecret) as any;
    req.user = {
      id: payload.id,
      username: payload.username,
      nickname: '',
      avatar: '',
      role: payload.role || 'user',
      isGuest: false,
      isBanned: false,
      chips: 0,
    };
    next();
  } catch {
    return res.status(401).json({ error: '登录已过期' });
  }
}

export async function authWithUser(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({ error: '未登录' });
  }
  const token = header.slice(7);
  try {
    const payload = jwt.verify(token, config.jwtSecret) as any;
    const dbUser = await get<any>('SELECT * FROM users WHERE id = ?', [payload.id]);
    if (!dbUser) return res.status(401).json({ error: '用户不存在' });
    if (dbUser.is_banned) return res.status(403).json({ error: '账号已被封禁' });
    req.user = {
      id: dbUser.id,
      username: dbUser.username,
      nickname: dbUser.nickname,
      avatar: dbUser.avatar,
      role: dbUser.role,
      isGuest: !!dbUser.is_guest,
      isBanned: !!dbUser.is_banned,
      chips: dbUser.chips,
    };
    next();
  } catch {
    return res.status(401).json({ error: '登录已过期' });
  }
}

export function adminRequired(req: Request, res: Response, next: NextFunction) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: '需要管理员权限' });
  }
  next();
}

// 游客拦截：禁止游客使用某些功能（聊天房、画板等）
export function guestBlocked(req: Request, res: Response, next: NextFunction) {
  if (req.user?.isGuest) {
    return res.status(403).json({ error: '游客请先注册/登录后再使用此功能' });
  }
  next();
}
