import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { get, all, run, newId } from '../db/db.js';
import { config } from '../config/index.js';
import { signToken, authWithUser } from '../middleware/auth.js';
import { validateUsername, validatePassword } from '../middleware/validate.js';

const router = Router();

// 注册
router.post('/register', async (req, res) => {
  const { username, password, nickname } = req.body;
  const errName = validateUsername(username || nickname);
  if (errName) return res.status(400).json({ error: errName });
  const errPw = validatePassword(password);
  if (errPw) return res.status(400).json({ error: errPw });

  const name = (username || nickname).trim();
  const nick = (nickname || username).trim();
  const exist = await get('SELECT id FROM users WHERE username = ?', [name]);
  if (exist) return res.status(409).json({ error: '用户名已存在' });

  const hash = await bcrypt.hash(password, 10);
  const id = newId('u_');
  await run(
    'INSERT INTO users (id, username, nickname, password_hash, avatar, role, chips, is_guest) VALUES (?,?,?,?,?,?,?,0)',
    [id, name, nick, hash, '', 'user', config.startingChips]
  );

  const user = await get<any>('SELECT * FROM users WHERE id = ?', [id]);
  const token = signToken({ id, username: name, nickname: nick, avatar: '', role: 'user', isGuest: false, isBanned: false, chips: config.startingChips });
  await run('INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)', [newId('a_'), id, 'register', 'user', id, '注册账号']);
  res.json({ token, user: publicUser(user) });
});

// 登录
router.post('/login', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: '用户名和密码不能为空' });

  const user = await get<any>('SELECT * FROM users WHERE username = ?', [username.trim()]);
  if (!user) return res.status(401).json({ error: '用户名或密码错误' });
  if (user.is_banned) return res.status(403).json({ error: '账号已被封禁' });

  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) return res.status(401).json({ error: '用户名或密码错误' });

  // 每日登录奖励
  const today = new Date().toISOString().slice(0, 10);
  if (user.last_bonus_date !== today) {
    await run('UPDATE users SET chips = chips + ?, last_bonus_date = ?, last_login = datetime(\'now\') WHERE id = ?', [config.dailyBonus, today, user.id]);
    user.chips += config.dailyBonus;
  } else {
    await run('UPDATE users SET last_login = datetime(\'now\') WHERE id = ?', [user.id]);
  }

  await run('INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail, ip) VALUES (?,?,?,?,?,?,?)', [newId('a_'), user.id, 'login', 'user', user.id, '登录', req.ip || '']);

  const token = signToken({ id: user.id, username: user.username, nickname: user.nickname, avatar: user.avatar, role: user.role, isGuest: !!user.is_guest, isBanned: false, chips: user.chips });
  res.json({ token, user: publicUser(user) });
});

// 游客模式
router.post('/guest', async (req, res) => {
  const { nickname } = req.body || {};
  const guestName = nickname?.trim() || `游客${Math.floor(1000 + Math.random() * 9000)}`;
  const id = newId('g_');
  await run(
    'INSERT INTO users (id, username, nickname, avatar, role, chips, is_guest) VALUES (?,?,?,?,?,?,1)',
    [id, 'guest_' + id, guestName, '', 'user', config.startingChips]
  );
  const user = await get<any>('SELECT * FROM users WHERE id = ?', [id]);
  const token = signToken({ id, username: user.username, nickname: user.nickname, avatar: '', role: 'user', isGuest: true, isBanned: false, chips: config.startingChips });
  res.json({ token, user: publicUser(user) });
});

// 获取当前用户信息
router.get('/me', authWithUser, async (req, res) => {
  const user = await get<any>('SELECT * FROM users WHERE id = ?', [req.user!.id]);
  res.json({ user: publicUser(user) });
});

// 更新昵称/头像
router.post('/me/update', authWithUser, async (req, res) => {
  const { nickname, avatar } = req.body;
  const user = await get<any>('SELECT * FROM users WHERE id = ?', [req.user!.id]);
  if (nickname !== undefined) {
    const err = validateUsername(nickname);
    if (err) return res.status(400).json({ error: err });
    await run('UPDATE users SET nickname = ?, updated_at = datetime(\'now\') WHERE id = ?', [nickname.trim(), req.user!.id]);
  }
  if (avatar !== undefined) {
    if (avatar.length > 200) return res.status(400).json({ error: '头像地址过长' });
    await run('UPDATE users SET avatar = ?, updated_at = datetime(\'now\') WHERE id = ?', [avatar, req.user!.id]);
  }
  const updated = await get<any>('SELECT * FROM users WHERE id = ?', [req.user!.id]);
  res.json({ user: publicUser(updated) });
});

// 每日任务与领取
router.get('/me/tasks', authWithUser, async (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const tasks = await all('SELECT * FROM daily_tasks');
  const progress = await all('SELECT * FROM user_daily_tasks WHERE user_id = ? AND task_date = ?', [req.user!.id, today]);
  const result = tasks.map((t) => {
    const p = progress.find((x) => x.task_code === t.code);
    return { ...t, progress: p?.progress || 0, claimed: p?.claimed || 0 };
  });
  res.json({ tasks: result, today });
});

router.post('/me/tasks/claim', authWithUser, async (req, res) => {
  const { code } = req.body;
  const today = new Date().toISOString().slice(0, 10);
  const task = await get<any>('SELECT * FROM daily_tasks WHERE code = ?', [code]);
  if (!task) return res.status(404).json({ error: '任务不存在' });
  const p = await get<any>('SELECT * FROM user_daily_tasks WHERE user_id = ? AND task_code = ? AND task_date = ?', [req.user!.id, code, today]);
  if (!p || p.claimed) return res.status(400).json({ error: '任务未完成或已领取' });
  if (p.progress < task.condition_value) return res.status(400).json({ error: '任务进度不足' });

  await run('UPDATE user_daily_tasks SET claimed = 1 WHERE user_id = ? AND task_code = ? AND task_date = ?', [req.user!.id, code, today]);
  await run('UPDATE users SET chips = chips + ? WHERE id = ?', [task.reward, req.user!.id]);
  res.json({ ok: true, reward: task.reward });
});

// 成就
router.get('/me/achievements', authWithUser, async (req, res) => {
  const allAch = await all('SELECT * FROM achievements');
  const mine = await all('SELECT achievement_code FROM user_achievements WHERE user_id = ?', [req.user!.id]);
  const unlocked = new Set(mine.map((m) => m.achievement_code));
  const result = allAch.map((a) => ({ ...a, unlocked: unlocked.has(a.code) }));
  res.json({ achievements: result });
});

// 战绩
router.get('/me/history', authWithUser, async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit as string) || 20, 100);
  const history = await all(
    'SELECT * FROM hand_history WHERE user_id = ? ORDER BY created_at DESC LIMIT ?',
    [req.user!.id, limit]
  );
  const stats = await get<any>(
    'SELECT total_games, total_wins, total_losses, total_pushes, total_bet, chips FROM users WHERE id = ?',
    [req.user!.id]
  );
  res.json({ history, stats });
});

// 排行榜
router.get('/leaderboard', async (req, res) => {
  const list = await all('SELECT * FROM leaderboard ORDER BY chips DESC LIMIT 50');
  res.json({ leaderboard: list });
});

// 充值（仅管理员可用，防止普通玩家随便给自己加筹码）
router.post('/me/recharge', authWithUser, async (req, res) => {
  if (req.user!.role !== 'admin') return res.status(403).json({ error: '只有管理员才能充值' });
  const { amount } = req.body;
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0 || n > 1000000) return res.status(400).json({ error: '充值金额无效' });
  await run('UPDATE users SET chips = chips + ? WHERE id = ?', [Math.floor(n), req.user!.id]);
  const user = await get<any>('SELECT * FROM users WHERE id = ?', [req.user!.id]);
  await run('INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)', [newId('a_'), req.user!.id, 'recharge', 'user', req.user!.id, `充值 ${Math.floor(n)}`]);
  res.json({ user: publicUser(user) });
});

// 成为管理员：输入密码 341144，将当前用户设为管理员，头像改为狼 🐺
router.post('/become-admin', authWithUser, async (req, res) => {
  // 游客账号不能成为管理员（无密码登录的临时账号，禁止提权）
  if (req.user!.isGuest) {
    return res.status(403).json({ error: '游客账号不能成为管理员，请先注册/登录正式账号' });
  }
  const { password } = req.body;
  if (password !== config.grantPassword) {
    return res.status(403).json({ error: '密码错误' });
  }
  await run("UPDATE users SET role = 'admin', avatar = '🐺' WHERE id = ?", [req.user!.id]);
  await run(
    'INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)',
    [newId('a_'), req.user!.id, 'become_admin', 'user', req.user!.id, '通过密码成为管理员']
  );
  const user = await get<any>('SELECT * FROM users WHERE id = ?', [req.user!.id]);
  res.json({ user: publicUser(user) });
});

// 狼王管理员密码充值：输入密码 341144 给指定玩家（含自己）充值指定金额筹码或钻石
router.post('/admin-grant', authWithUser, async (req, res) => {
  const { password, targetNickname, asset } = req.body;
  // 只允许管理员角色调用（狼王已设为 admin）
  if (req.user!.role !== 'admin') {
    return res.status(403).json({ error: '需要管理员权限' });
  }
  if (password !== config.grantPassword) {
    return res.status(403).json({ error: '密码错误' });
  }
  const nickname = (targetNickname || '').trim();
  if (!nickname) return res.status(400).json({ error: '请输入目标玩家昵称' });

  const target = await get<any>('SELECT * FROM users WHERE nickname = ?', [nickname]);
  if (!target) return res.status(404).json({ error: '玩家不存在' });

  const amount = Math.floor(Number(req.body.amount));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
    return res.status(400).json({ error: '充值金额无效（1 - 1000000）' });
  }
  const a = asset === 'diamonds' ? 'diamonds' : 'chips';

  await run(`UPDATE users SET ${a} = ${a} + ? WHERE id = ?`, [amount, target.id]);
  // 钻石充值记钻石流水，筹码充值记审计
  if (a === 'diamonds') {
    const after = await get<any>('SELECT diamonds FROM users WHERE id = ?', [target.id]);
    await run('INSERT INTO diamond_ledger (id, user_id, change, reason, target_id, balance_after) VALUES (?,?,?,?,?,?)',
      [newId('dl_'), target.id, amount, 'admin_grant', '', after.diamonds]);
  }
  await run(
    'INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)',
    [newId('a_'), req.user!.id, 'admin_grant', 'user', target.id, `密码充值给 ${target.nickname} +${amount} ${a === 'chips' ? '筹码' : '钻石'}`]
  );

  const updated = await get<any>('SELECT * FROM users WHERE id = ?', [target.id]);

  // 通过 socket 通知目标玩家刷新筹码（房间/大厅实时显示）
  try {
    const io = (globalThis as any).__io;
    const userSockets = (globalThis as any).__userSockets as Map<string, Set<string>> | undefined;
    if (io && userSockets) {
      const targetSockets = userSockets.get(target.id);
      if (targetSockets) {
        for (const sid of targetSockets) {
          io.to(sid).emit('chips:updated', { userId: target.id, asset: a, amount });
        }
      }
    }
  } catch (e) {
    // 通知失败不影响充值结果
  }

  res.json({ ok: true, amount, asset: a, target: publicUser(updated) });
});

// 救济申请：筹码为负时向系统申请 500 筹码，记录被救济次数
router.post('/me/relief', authWithUser, async (req, res) => {
  const user = await get<any>('SELECT * FROM users WHERE id = ?', [req.user!.id]);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  if (user.chips >= 0) {
    return res.status(400).json({ error: '你的筹码不为负，无需救济' });
  }

  const reliefAmount = config.reliefChips || 500;
  await run('UPDATE users SET chips = chips + ?, relief_count = relief_count + 1 WHERE id = ?', [reliefAmount, req.user!.id]);
  await run(
    'INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)',
    [newId('a_'), req.user!.id, 'relief', 'user', req.user!.id, `申请救济 +${reliefAmount} 筹码`]
  );

  const updated = await get<any>('SELECT * FROM users WHERE id = ?', [req.user!.id]);
  res.json({ ok: true, amount: reliefAmount, user: publicUser(updated) });
});

export function publicUser(u: any) {
  return {
    id: u.id,
    username: u.username,
    nickname: u.nickname,
    avatar: u.avatar,
    role: u.role,
    chips: u.chips,
    diamonds: u.diamonds || 0,
    isGuest: !!u.is_guest,
    totalGames: u.total_games,
    totalWins: u.total_wins,
    totalLosses: u.total_losses,
    totalPushes: u.total_pushes,
    totalBet: u.total_bet,
    reliefCount: u.relief_count || 0,
  };
}

export default router;
