import { Router } from 'express';
import { authWithUser, adminRequired } from '../middleware/auth.js';
import { all, get, run, newId } from '../db/db.js';
import { roomManager } from '../game/RoomManager.js';

const router = Router();
router.use(authWithUser, adminRequired);

// ===== 概览统计 =====
router.get('/stats', async (req, res) => {
  const users = await get<any>('SELECT COUNT(*) as c FROM users');
  const online = (globalThis as any).__onlineCount || 0;
  const games = await get<any>('SELECT COUNT(*) as c FROM game_rounds');
  const hands = await get<any>('SELECT COUNT(*) as c FROM hand_history');
  const totalBet = await get<any>('SELECT COALESCE(SUM(total_bet),0) as s FROM users');
  const totalWins = await get<any>('SELECT COALESCE(SUM(total_wins),0) as s FROM users');
  const totalGames = await get<any>('SELECT COALESCE(SUM(total_games),0) as s FROM users');

  res.json({
    stats: {
      totalUsers: users.c,
      onlineUsers: online,
      activeRooms: roomManager.count(),
      totalRounds: games.c,
      totalHands: hands.c,
      totalBet: totalBet.s,
      totalWins: totalWins.s,
      totalGames: totalGames.s,
      winRate: totalGames.s > 0 ? ((totalWins.s / totalGames.s) * 100).toFixed(2) : 0,
    },
  });
});

// ===== 用户管理 =====
router.get('/users', async (req, res) => {
  const keyword = (req.query.keyword as string) || '';
  const page = Math.max(1, parseInt(req.query.page as string) || 1);
  const size = Math.min(100, parseInt(req.query.size as string) || 20);
  const offset = (page - 1) * size;

  let where = 'WHERE 1=1';
  const params: any[] = [];
  if (keyword) {
    where += ' AND (nickname LIKE ? OR username LIKE ? OR id LIKE ?)';
    params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
  }
  const total = await get<any>(`SELECT COUNT(*) as c FROM users ${where}`, params);
  const list = await all(`SELECT id, username, nickname, avatar, role, chips, relief_count, is_guest, is_banned, total_games, total_wins, total_losses, total_pushes, total_bet, created_at FROM users ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`, [...params, size, offset]);
  res.json({ users: list, total: total.c, page, size });
});

// 调整筹码
router.post('/users/:id/chips', async (req, res) => {
  const { amount } = req.body;
  const n = parseInt(amount);
  if (!Number.isFinite(n)) return res.status(400).json({ error: '金额无效' });
  const user = await get('SELECT id FROM users WHERE id = ?', [req.params.id]);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  await run('UPDATE users SET chips = chips + ? WHERE id = ?', [n, req.params.id]);
  await run('INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)', [newId('a_'), req.user!.id, 'admin_adjust_chips', 'user', req.params.id, `调整筹码 ${n}`]);
  res.json({ ok: true });
});

// 抹除某用户的被救济次数
router.post('/users/:id/relief-count', async (req, res) => {
  const user = await get('SELECT id, nickname, relief_count FROM users WHERE id = ?', [req.params.id]);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  await run('UPDATE users SET relief_count = 0 WHERE id = ?', [req.params.id]);
  await run('INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)', [newId('a_'), req.user!.id, 'admin_clear_relief', 'user', req.params.id, `抹除 ${user.nickname} 的被救济次数（原 ${user.relief_count || 0} 次）`]);
  res.json({ ok: true });
});

// 封禁/解封
router.post('/users/:id/ban', async (req, res) => {
  const { banned, reason } = req.body;
  const user = await get('SELECT id FROM users WHERE id = ?', [req.params.id]);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  await run('UPDATE users SET is_banned = ?, ban_reason = ? WHERE id = ?', [banned ? 1 : 0, reason || '', req.params.id]);
  await run('INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)', [newId('a_'), req.user!.id, banned ? 'admin_ban' : 'admin_unban', 'user', req.params.id, reason || '']);
  res.json({ ok: true });
});

// ===== 房间监控 =====
router.get('/rooms', async (req, res) => {
  const rooms = roomManager.allRooms().map((r: any) => {
    const state = r.getPublicState();
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      status: r.status,
      gameType: r.gameType || 'blackjack',
      roundNo: state.roundNo,
      phase: state.phase,
      players: state.players.map((p: any) => ({ nickname: p.nickname, chips: p.chips, connected: p.connected, isSpectator: p.isSpectator })),
      minBet: r.minBet,
      maxBet: r.maxBet,
    };
  });
  res.json({ rooms });
});

// 关闭房间
router.post('/rooms/:id/close', async (req, res) => {
  roomManager.deleteRoom(req.params.id);
  await run('INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)', [newId('a_'), req.user!.id, 'admin_close_room', 'room', req.params.id, '关闭房间']);
  res.json({ ok: true });
});

// ===== 日志审计 =====
router.get('/logs', async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page as string) || 1);
  const size = Math.min(100, parseInt(req.query.size as string) || 30);
  const offset = (page - 1) * size;
  const action = (req.query.action as string) || '';
  let where = 'WHERE 1=1';
  const params: any[] = [];
  if (action) {
    where += ' AND action = ?';
    params.push(action);
  }
  const total = await get<any>(`SELECT COUNT(*) as c FROM audit_logs ${where}`, params);
  const logs = await all(`SELECT * FROM audit_logs ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`, [...params, size, offset]);
  res.json({ logs, total: total.c, page, size });
});

// ===== 公告管理 =====
router.get('/announcements', async (req, res) => {
  const list = await all('SELECT * FROM announcements ORDER BY created_at DESC');
  res.json({ announcements: list });
});

router.post('/announcements', async (req, res) => {
  const { title, content, type } = req.body;
  if (!title || !content) return res.status(400).json({ error: '标题和内容不能为空' });
  await run('INSERT INTO announcements (id, title, content, type) VALUES (?,?,?,?)', [newId('ann_'), title, content, type || 'system']);
  res.json({ ok: true });
});

router.post('/announcements/:id/toggle', async (req, res) => {
  const a = await get('SELECT is_active FROM announcements WHERE id = ?', [req.params.id]);
  if (!a) return res.status(404).json({ error: '公告不存在' });
  await run('UPDATE announcements SET is_active = ? WHERE id = ?', [a.is_active ? 0 : 1, req.params.id]);
  res.json({ ok: true });
});

router.delete('/announcements/:id', async (req, res) => {
  await run('DELETE FROM announcements WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
});

// ===== 举报审核 =====
router.get('/reports', async (req, res) => {
  const list = await all(
    `SELECT r.*, u1.nickname as reporter_name, u2.nickname as target_name
     FROM reports r
     LEFT JOIN users u1 ON u1.id = r.reporter_id
     LEFT JOIN users u2 ON u2.id = r.target_id
     ORDER BY r.created_at DESC`
  );
  res.json({ reports: list });
});

router.post('/reports/:id/resolve', async (req, res) => {
  const { status } = req.body; // resolved | dismissed
  await run('UPDATE reports SET status = ?, handled_by = ? WHERE id = ?', [status, req.user!.id, req.params.id]);
  res.json({ ok: true });
});

export default router;
