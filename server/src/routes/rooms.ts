import { Router } from 'express';
import { roomManager } from '../game/RoomManager.js';
import { authWithUser } from '../middleware/auth.js';
import { all, get, run, newId } from '../db/db.js';

const router = Router();

// 房间列表
router.get('/rooms', authWithUser, async (req, res) => {
  res.json({ rooms: await roomManager.listRooms() });
});

// 创建房间
router.post('/rooms', authWithUser, async (req, res) => {
  const { name, minBet, maxBet, maxPlayers, isPrivate, password, gameType, isFreeMode, allowSpectate, chipThreshold } = req.body;
  if (!name || typeof name !== 'string' || name.trim().length < 1 || name.trim().length > 30) {
    return res.status(400).json({ error: '房间名称为 1-30 个字符' });
  }
  const minB = Math.max(10, parseInt(minBet) || 10);
  const maxB = Math.min(100000, parseInt(maxBet) || 100000);
  const maxP = Math.min(6, Math.max(2, parseInt(maxPlayers) || 6));
  const gt = (gameType === 'texas' || gameType === 'doudizhu' || gameType === 'blackjack' || gameType === 'xiangqi') ? gameType : 'blackjack';
  const room = await roomManager.createRoom({
    hostId: req.user!.id,
    name: name.trim(),
    minBet: minB,
    maxBet: maxB,
    maxPlayers: maxP,
    isPrivate: !!isPrivate,
    password: password || '',
    gameType: gt,
    isFreeMode: !!isFreeMode,
    // 棋类专属参数（非棋类房间忽略）
    allowSpectate: allowSpectate !== false,
    chipThreshold: Math.max(0, parseInt(chipThreshold) || 0),
  });
  res.json({
    room: {
      id: room.id,
      code: room.code,
      name: room.name,
      minBet: room.minBet,
      maxBet: room.maxBet,
      maxPlayers: room.maxPlayers,
      isPrivate: room.isPrivate,
      gameType: gt,
      isFreeMode: !!room.isFreeMode,
    },
  });
});

// 通过房间码查询房间
router.get('/rooms/code/:code', authWithUser, async (req, res) => {
  const room = await roomManager.getRoomByCode(req.params.code);
  if (!room) return res.status(404).json({ error: '房间不存在' });
  res.json({
    room: { id: room.id, code: room.code, name: room.name, hasPassword: !!room.password, isPrivate: room.isPrivate },
  });
});

// 获取房间历史聊天
router.get('/rooms/:id/messages', authWithUser, async (req, res) => {
  const messages = await all(
    'SELECT id, room_id, user_id, nickname, avatar, content, type, created_at FROM chat_messages WHERE room_id = ? ORDER BY created_at DESC LIMIT 50',
    [req.params.id]
  );
  res.json({ messages: messages.reverse() });
});

// 好友相关
router.get('/friends', authWithUser, async (req, res) => {
  const friends = await all(
    `SELECT u.id, u.nickname, u.avatar, u.chips, f.status
     FROM friendships f JOIN users u ON u.id = f.friend_id
     WHERE f.user_id = ? AND f.status = 'accepted'`,
    [req.user!.id]
  );
  const requests = await all(
    `SELECT u.id, u.nickname, u.avatar, f.status
     FROM friendships f JOIN users u ON u.id = f.user_id
     WHERE f.friend_id = ? AND f.status = 'pending'`,
    [req.user!.id]
  );
  res.json({ friends, requests });
});

// 添加好友（通过昵称）
router.post('/friends/add', authWithUser, async (req, res) => {
  const { nickname } = req.body;
  if (!nickname) return res.status(400).json({ error: '请输入昵称' });
  const target = await get<any>('SELECT * FROM users WHERE nickname = ?', [nickname.trim()]);
  if (!target) return res.status(404).json({ error: '用户不存在' });
  if (target.id === req.user!.id) return res.status(400).json({ error: '不能添加自己' });
  const exist = await get('SELECT 1 FROM friendships WHERE user_id = ? AND friend_id = ?', [req.user!.id, target.id]);
  if (exist) return res.status(400).json({ error: '已经是好友或已发送请求' });
  await run('INSERT INTO friendships (user_id, friend_id, status) VALUES (?,?,?)', [req.user!.id, target.id, 'pending']);
  res.json({ ok: true });
});

// 接受好友请求
router.post('/friends/accept', authWithUser, async (req, res) => {
  const { userId } = req.body;
  const req1 = await get('SELECT 1 FROM friendships WHERE user_id = ? AND friend_id = ? AND status = ?', [userId, req.user!.id, 'pending']);
  if (!req1) return res.status(404).json({ error: '请求不存在' });
  await run("UPDATE friendships SET status = 'accepted' WHERE user_id = ? AND friend_id = ?", [userId, req.user!.id]);
  await run("INSERT INTO friendships (user_id, friend_id, status) VALUES (?,?,?) ON CONFLICT(user_id, friend_id) DO UPDATE SET status = 'accepted'", [req.user!.id, userId, 'accepted']);
  res.json({ ok: true });
});

// 屏蔽用户
router.post('/block', authWithUser, async (req, res) => {
  const { userId } = req.body;
  if (!userId) return res.status(400).json({ error: '参数缺失' });
  await run("INSERT INTO friendships (user_id, friend_id, status) VALUES (?,?,?) ON CONFLICT(user_id, friend_id) DO UPDATE SET status = 'blocked'", [req.user!.id, userId, 'blocked']);
  res.json({ ok: true });
});

// 举报
router.post('/report', authWithUser, async (req, res) => {
  const { targetId, roomId, reason, detail } = req.body;
  if (!targetId || !reason) return res.status(400).json({ error: '参数缺失' });
  const validReasons = ['辱骂', '作弊', '广告', '骚扰', '其他'];
  if (!validReasons.includes(reason)) return res.status(400).json({ error: '举报原因无效' });
  await run(
    'INSERT INTO reports (id, reporter_id, target_id, room_id, reason, detail) VALUES (?,?,?,?,?,?)',
    [newId('rep_'), req.user!.id, targetId, roomId || '', reason, detail || '']
  );
  res.json({ ok: true });
});

// 公告列表
router.get('/announcements', async (req, res) => {
  const list = await all("SELECT * FROM announcements WHERE is_active = 1 ORDER BY created_at DESC");
  res.json({ announcements: list });
});

export default router;
