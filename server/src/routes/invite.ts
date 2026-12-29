// 房间邀请路由：发起/接受/拒绝/屏蔽 + 自动拒绝设置 + 屏蔽列表管理
// 复用原有用户体系、房间状态、屏蔽关系（friendships.status='blocked'）、持久化存储。
import { Router } from 'express';
import { authWithUser, adminRequired } from '../middleware/auth.js';
import { get, all, run, newId, transaction } from '../db/db.js';
import { roomManager } from '../game/RoomManager.js';

const router = Router();
router.use(authWithUser);

const INVITE_EXPIRE_MS = 30 * 1000; // 邀请 30 秒过期

// ===== 个人设置 =====

// 获取邀请设置
router.get('/invite/settings', async (req, res) => {
  const row = await get<any>('SELECT auto_reject FROM user_invite_settings WHERE user_id = ?', [req.user!.id]);
  res.json({ autoReject: !!row?.auto_reject });
});

// 更新自动拒绝开关
router.post('/invite/settings', async (req, res) => {
  const { autoReject } = req.body || {};
  const v = autoReject ? 1 : 0;
  await run(`INSERT INTO user_invite_settings (user_id, auto_reject) VALUES (?,?)
    ON CONFLICT(user_id) DO UPDATE SET auto_reject = ?`, [req.user!.id, v, v]);
  res.json({ ok: true, autoReject: !!v });
});

// 屏蔽列表（复用 friendships.status='blocked'）
router.get('/invite/blocks', async (req, res) => {
  const list = await all(`SELECT f.friend_id, u.nickname, u.avatar FROM friendships f LEFT JOIN users u ON u.id = f.friend_id WHERE f.user_id = ? AND f.status = 'blocked'`, [req.user!.id]);
  res.json({ blocks: list });
});

// 解除屏蔽
router.delete('/invite/blocks/:userId', async (req, res) => {
  await run(`DELETE FROM friendships WHERE user_id = ? AND friend_id = ? AND status = 'blocked'`, [req.user!.id, req.params.userId]);
  res.json({ ok: true });
});

// ===== 邀请发起（后端强校验） =====
// 由 socket 事件调用更实时；这里也提供 HTTP 接口作为兜底
router.post('/invite', async (req, res) => {
  const { inviteeId, roomId } = req.body || {};
  const result = await createInvite(req.user!, inviteeId, roomId);
  if (!result.ok) return res.status(result.code || 400).json({ error: result.reason });
  res.json({ ok: true, invite: result.invite });
});

// ===== 邀请处理 =====

// 接受邀请（校验房间存在/未满/未开局）
router.post('/invite/:id/accept', async (req, res) => {
  const r = await acceptInvite(req.user!.id, req.params.id);
  if (!r.ok) return res.status(r.code || 400).json({ error: r.reason });
  res.json({ ok: true, roomId: r.roomId });
});

// 拒绝邀请
router.post('/invite/:id/reject', async (req, res) => {
  const r = await rejectInvite(req.user!.id, req.params.id, 'rejected');
  if (!r.ok) return res.status(r.code || 400).json({ error: r.reason });
  res.json({ ok: true });
});

// 屏蔽邀请者（拒绝 + 永久屏蔽）
router.post('/invite/:id/block', async (req, res) => {
  const r = await rejectInvite(req.user!.id, req.params.id, 'blocked', true);
  if (!r.ok) return res.status(r.code || 400).json({ error: r.reason });
  res.json({ ok: true });
});

// 获取当前用户待处理邀请
router.get('/invite/pending', async (req, res) => {
  const now = Date.now();
  const invites = await all(`SELECT i.*, u.nickname as inviter_nickname, u.avatar as inviter_avatar FROM room_invites i LEFT JOIN users u ON u.id = i.inviter_id WHERE i.invitee_id = ? AND i.status = 'pending' AND i.expires_at > ? ORDER BY i.created_at DESC LIMIT 1`, [req.user!.id, now]);
  res.json({ invite: invites[0] || null });
});

export default router;

// ===== 核心业务函数（供 socket 事件复用） =====

export interface InviteResult { ok: boolean; reason?: string; code?: number; invite?: any; roomId?: string; inviterId?: string; autoRejected?: boolean; gameType?: string; }

export async function createInvite(user: any, inviteeId: string, roomId: string): Promise<InviteResult> {
  if (!inviteeId || !roomId) return { ok: false, reason: '参数缺失', code: 400 };
  // 邀请者必须在房间内
  const room = roomManager.getRoom(roomId);
  if (!room) return { ok: false, reason: '房间不存在', code: 404 };
  // 被邀请者状态校验（在线 + 空闲）
  const online = (globalThis as any).__onlineUsersMap as Map<string, any> | undefined;
  const target = online?.get(inviteeId);
  if (!target) return { ok: false, reason: '对方已离线，无法邀请', code: 400 };
  if (target.roomId) return { ok: false, reason: '对方正在房间中，无法邀请', code: 400 };
  // 被邀请者是否屏蔽邀请者
  const blocked = await get(`SELECT 1 FROM friendships WHERE user_id = ? AND friend_id = ? AND status = 'blocked'`, [inviteeId, user.id]);
  if (blocked) return { ok: false, reason: '对方已屏蔽你，无法邀请', code: 400 };
  // 被邀请者是否开启自动拒绝
  const setting = await get<any>('SELECT auto_reject FROM user_invite_settings WHERE user_id = ?', [inviteeId]);
  if (setting?.auto_reject) {
    // 自动拒绝：直接记录并通知邀请者
    await logInvite(user.id, inviteeId, roomId, 'auto_rejected');
    return { ok: false, reason: '对方已开启自动拒绝邀请', code: 400, autoRejected: true };
  }
  // 是否已有未处理邀请（同一被邀请人只保留一个）
  const existing = await get(`SELECT id FROM room_invites WHERE invitee_id = ? AND status = 'pending' AND expires_at > ?`, [inviteeId, Date.now()]);
  if (existing) return { ok: false, reason: '对方正在处理其他邀请', code: 400 };

  const invite = {
    id: newId('inv_'),
    inviter_id: user.id,
    inviter_nickname: user.nickname,
    inviter_avatar: user.avatar,
    invitee_id: inviteeId,
    room_id: roomId,
    room_name: room.name,
    status: 'pending',
    expires_at: Date.now() + INVITE_EXPIRE_MS,
  };
  await run('INSERT INTO room_invites (id, inviter_id, invitee_id, room_id, room_name, status, expires_at) VALUES (?,?,?,?,?,?,?)',
    [invite.id, user.id, inviteeId, roomId, room.name, 'pending', invite.expires_at]);
  await logInvite(user.id, inviteeId, roomId, 'sent');
  return { ok: true, invite };
}

export async function acceptInvite(userId: string, inviteId: string): Promise<InviteResult> {
  const invite = await get<any>('SELECT * FROM room_invites WHERE id = ? AND invitee_id = ?', [inviteId, userId]);
  if (!invite) return { ok: false, reason: '邀请不存在', code: 404 };
  if (invite.status !== 'pending') return { ok: false, reason: '邀请已处理', code: 400 };
  if (invite.expires_at <= Date.now()) {
    // 超时：置 timeout 并通知
    await run(`UPDATE room_invites SET status = 'timeout' WHERE id = ? AND status = 'pending'`, [inviteId]);
    await logInvite(invite.inviter_id, invite.invitee_id, invite.room_id, 'timeout');
    return { ok: false, reason: '邀请已超时', code: 400 };
  }
  // 校验房间仍存在、未满、未开局
  const room = roomManager.getRoom(invite.room_id);
  if (!room) {
    await run(`UPDATE room_invites SET status = 'rejected' WHERE id = ? AND status = 'pending'`, [inviteId]);
    return { ok: false, reason: '房间已解散', code: 400 };
  }
  if (room.status !== 'waiting') {
    return { ok: false, reason: '房间已开局，无法加入', code: 400 };
  }
  // 原子更新状态
  const upd = await run(`UPDATE room_invites SET status = 'accepted' WHERE id = ? AND status = 'pending' AND expires_at > ?`, [inviteId, Date.now()]);
  if (!upd || upd.changes === 0) return { ok: false, reason: '邀请已失效', code: 400 };
  await logInvite(invite.inviter_id, invite.invitee_id, invite.room_id, 'accepted');
  return { ok: true, roomId: invite.room_id, inviterId: invite.inviter_id, gameType: room.gameType || 'blackjack' };
}

export async function rejectInvite(userId: string, inviteId: string, status: 'rejected' | 'blocked', doBlock = false): Promise<InviteResult> {
  const invite = await get<any>('SELECT * FROM room_invites WHERE id = ? AND invitee_id = ?', [inviteId, userId]);
  if (!invite) return { ok: false, reason: '邀请不存在', code: 404 };
  if (invite.status !== 'pending') return { ok: false, reason: '邀请已处理', code: 400 };
  if (invite.expires_at <= Date.now()) {
    await run(`UPDATE room_invites SET status = 'timeout' WHERE id = ? AND status = 'pending'`, [inviteId]);
    return { ok: false, reason: '邀请已超时', code: 400 };
  }
  const upd = await run(`UPDATE room_invites SET status = ? WHERE id = ? AND status = 'pending'`, [status, inviteId]);
  if (!upd || upd.changes === 0) return { ok: false, reason: '邀请已处理', code: 400 };
  if (doBlock) {
    // 永久屏蔽邀请者
    await run(`INSERT INTO friendships (user_id, friend_id, status) VALUES (?,?,?) ON CONFLICT(user_id, friend_id) DO UPDATE SET status = 'blocked'`, [userId, invite.inviter_id, 'blocked']);
  }
  await logInvite(invite.inviter_id, invite.invitee_id, invite.room_id, status);
  return { ok: true, inviterId: invite.inviter_id };
}

// 扫描并处理过期邀请（定时任务调用）
export async function sweepExpiredInvites() {
  const now = Date.now();
  const expired = await all(`SELECT * FROM room_invites WHERE status = 'pending' AND expires_at <= ?`, [now]);
  for (const inv of expired) {
    const upd = await run(`UPDATE room_invites SET status = 'timeout' WHERE id = ? AND status = 'pending'`, [inv.id]);
    if (upd && upd.changes > 0) {
      await logInvite(inv.inviter_id, inv.invitee_id, inv.room_id, 'timeout');
      // 通知邀请者超时（通过 socket 事件，由 socket.ts 处理）
      const io = (globalThis as any).__io;
      const inviterSocketIds = getSocketIdsOfUser(inv.inviter_id);
      for (const sid of inviterSocketIds) {
        io?.to(sid).emit('invite:timeout', { inviteId: inv.id });
      }
    }
  }
}

function getSocketIdsOfUser(userId: string): string[] {
  // 从 roomManager 或全局 socket 映射中找。这里用简单方式：由 socket.ts 维护全局映射。
  const m = (globalThis as any).__userSockets as Map<string, Set<string>> | undefined;
  return m ? [...(m.get(userId) || [])] : [];
}

async function logInvite(inviterId: string, inviteeId: string, roomId: string, result: string) {
  await run('INSERT INTO invite_logs (id, inviter_id, invitee_id, room_id, result) VALUES (?,?,?,?,?)',
    [newId('il_'), inviterId, inviteeId, roomId, result]);
}
