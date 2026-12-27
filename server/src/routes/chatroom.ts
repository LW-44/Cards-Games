// 聊天房路由：消息/禁言/置顶/红包/钻石兑换
// 复用原有本地筹码账本（users.chips）+ 新增钻石（users.diamonds）
import { Router } from 'express';
import { authWithUser, adminRequired, guestBlocked } from '../middleware/auth.js';
import { get, all, run, newId, transaction } from '../db/db.js';
import { config } from '../config/index.js';

const router = Router();
router.use(authWithUser);
router.use('/chatroom', guestBlocked);

const DIAMOND_CHIPS = 5000; // 1 钻石 = 5000 筹码
const REDPACK_EXPIRE_MS = 24 * 60 * 60 * 1000; // 红包 24 小时过期

function isAdmin(req: any): boolean {
  return req.user?.role === 'admin';
}

// 是否被禁言（管理员免疫）
async function isMuted(userId: string, role: string): Promise<{ muted: boolean; until: number }> {
  if (role === 'admin') return { muted: false, until: 0 };
  const row = await get<any>('SELECT until FROM chat_mutes WHERE user_id = ?', [userId]);
  if (!row) return { muted: false, until: 0 };
  if (row.until === 0) return { muted: true, until: 0 }; // 永久
  if (row.until > Date.now()) return { muted: true, until: row.until };
  return { muted: false, until: row.until }; // 已到期
}

async function logAction(userId: string, action: string, targetType: string, targetId: string, detail: string) {
  await run('INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)',
    [newId('a_'), userId, action, targetType, targetId, detail]);
}

// ===== 消息 =====
router.get('/chatroom/messages', async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page as string) || 1);
  const size = Math.min(100, parseInt(req.query.size as string) || 30);
  const offset = (page - 1) * size;
  const cnt = await get<any>('SELECT COUNT(*) as c FROM chat_room_messages');
  const total = cnt?.c || 0;
  const messages = await all(
    'SELECT * FROM chat_room_messages ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?',
    [size, offset]
  );
  res.json({ messages: messages.reverse(), total, page, size });
});

// 发消息（禁言拦截）
router.post('/chatroom/messages', async (req, res) => {
  const { muted } = await isMuted(req.user!.id, req.user!.role);
  if (muted) return res.status(403).json({ error: '你已被禁言，不能发送消息' });
  const { type, content, image_path } = req.body || {};
  const t = ['text', 'image', 'emoji'].includes(type) ? type : 'text';
  const c = String(content || '').slice(0, 2000);
  const msg = {
    id: newId('cm_'),
    user_id: req.user!.id,
    nickname: req.user!.nickname,
    avatar: req.user!.avatar,
    type: t,
    content: c,
    image_path: image_path || '',
  };
  if (t === 'image' && !msg.image_path) return res.status(400).json({ error: '缺少图片' });
  await run('INSERT INTO chat_room_messages (id, user_id, nickname, avatar, type, content, image_path) VALUES (?,?,?,?,?,?,?)',
    [msg.id, msg.user_id, msg.nickname, msg.avatar, msg.type, msg.content, msg.image_path]);
  res.json({ message: msg });
});

// ===== 禁言（管理员） =====
router.get('/chatroom/mutes', adminRequired, async (req, res) => {
  const mutes = await all(`SELECT cm.*, u.nickname FROM chat_mutes cm LEFT JOIN users u ON u.id = cm.user_id`);
  res.json({ mutes });
});

router.post('/chatroom/mutes/:userId', adminRequired, async (req, res) => {
  const target = await get<any>('SELECT * FROM users WHERE id = ?', [req.params.userId]);
  if (!target) return res.status(404).json({ error: '用户不存在' });
  if (target.role === 'admin') return res.status(400).json({ error: '不能禁言管理员' });
  const { durationMinutes, reason } = req.body || {};
  // durationMinutes = 0 表示永久；否则为分钟数
  const dur = Number(durationMinutes) || 0;
  const until = dur <= 0 ? 0 : Date.now() + dur * 60 * 1000;
  await run(`INSERT INTO chat_mutes (user_id, until, reason, by_admin) VALUES (?,?,?,?)
    ON CONFLICT(user_id) DO UPDATE SET until = ?, reason = ?, by_admin = ?`,
    [req.params.userId, until, reason || '', req.user!.id, until, reason || '', req.user!.id]);
  await logAction(req.user!.id, 'chat_mute', 'user', req.params.userId, `${dur <= 0 ? '永久禁言' : `禁言 ${dur} 分钟`} ${target.nickname}，原因：${reason || ''}`);
  res.json({ ok: true, until });
});

// 解禁
router.delete('/chatroom/mutes/:userId', adminRequired, async (req, res) => {
  const row = await get('SELECT user_id FROM chat_mutes WHERE user_id = ?', [req.params.userId]);
  if (!row) return res.status(404).json({ error: '该用户未被禁言' });
  await run('DELETE FROM chat_mutes WHERE user_id = ?', [req.params.userId]);
  await logAction(req.user!.id, 'chat_unmute', 'user', req.params.userId, `解除禁言`);
  res.json({ ok: true });
});

// 当前用户禁言状态
router.get('/chatroom/mute-status', async (req, res) => {
  const { muted, until } = await isMuted(req.user!.id, req.user!.role);
  res.json({ muted, until });
});

// ===== 置顶 =====
router.get('/chatroom/pin', async (req, res) => {
  const pin = await get('SELECT * FROM chat_pins ORDER BY created_at DESC LIMIT 1');
  res.json({ pin: pin || null });
});

router.post('/chatroom/pin', adminRequired, async (req, res) => {
  const { content, msg_id } = req.body || {};
  if (!content && !msg_id) return res.status(400).json({ error: '置顶内容不能为空' });
  // 替换置顶：先删旧的再插新的
  await run('DELETE FROM chat_pins');
  const pin = {
    id: newId('pin_'),
    msg_id: msg_id || '',
    content: String(content || ''),
    by_admin: req.user!.id,
  };
  await run('INSERT INTO chat_pins (id, msg_id, content, by_admin) VALUES (?,?,?,?)',
    [pin.id, pin.msg_id, pin.content, pin.by_admin]);
  await logAction(req.user!.id, 'chat_pin', 'pin', pin.id, `置顶信息：${pin.content || pin.msg_id}`);
  res.json({ pin });
});

router.delete('/chatroom/pin', adminRequired, async (req, res) => {
  await run('DELETE FROM chat_pins');
  await logAction(req.user!.id, 'chat_unpin', 'pin', '', '取消置顶');
  res.json({ ok: true });
});

// ===== 红包 =====
// 发送红包（禁言拦截 + 原子扣费）
router.post('/chatroom/redpacks', async (req, res) => {
  const { muted } = await isMuted(req.user!.id, req.user!.role);
  if (muted) return res.status(403).json({ error: '你已被禁言，不能发红包' });
  const { kind, asset, total, count } = req.body || {};
  const k = ['equal', 'lucky'].includes(kind) ? kind : 'equal';
  const a = ['chips', 'diamonds'].includes(asset) ? asset : 'chips';
  const n = Math.floor(Number(total));
  const cnt = Math.floor(Number(count));
  if (!Number.isFinite(n) || n <= 0) return res.status(400).json({ error: '红包金额无效' });
  if (!Number.isFinite(cnt) || cnt <= 0) return res.status(400).json({ error: '红包个数无效' });
  if (n < cnt) return res.status(400).json({ error: '每个红包至少 1 筹码' });

  try {
    const pack = await transaction(async () => {
      const user = await get<any>('SELECT chips, diamonds FROM users WHERE id = ?', [req.user!.id]);
      const balance = a === 'chips' ? user.chips : user.diamonds;
      if (balance < n) {
        const err: any = new Error(`余额不足，需要 ${n} ${a === 'chips' ? '筹码' : '钻石'}`);
        err.code = 'INSUFFICIENT';
        throw err;
      }
      // 扣费（条件扣，防并发超扣）
      const col = a === 'chips' ? 'chips' : 'diamonds';
      const upd = await run(`UPDATE users SET ${col} = ${col} - ? WHERE id = ? AND ${col} >= ?`, [n, req.user!.id, n]);
      if (!upd || upd.changes === 0) {
        const err: any = new Error(`余额不足，需要 ${n} ${a === 'chips' ? '筹码' : '钻石'}`);
        err.code = 'INSUFFICIENT';
        throw err;
      }
      const pack = {
        id: newId('rp_'),
        sender_id: req.user!.id,
        kind: k,
        asset: a,
        total: n,
        count: cnt,
        remaining: n,
        remaining_count: cnt,
        status: 'active',
        expired_at: new Date(Date.now() + REDPACK_EXPIRE_MS).toISOString(),
      };
      await run('INSERT INTO chat_redpacks (id, sender_id, kind, asset, total, count, remaining, remaining_count, status, expired_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
        [pack.id, pack.sender_id, pack.kind, pack.asset, pack.total, pack.count, pack.remaining, pack.remaining_count, pack.status, pack.expired_at]);
      // 记流水
      const after = await get<any>(`SELECT ${col} as bal FROM users WHERE id = ?`, [req.user!.id]);
      const ledgerTable = a === 'chips' ? 'chip_ledger' : 'diamond_ledger';
      await run(`INSERT INTO ${ledgerTable} (id, user_id, change, reason, target_id, balance_after) VALUES (?,?,?,?,?,?)`,
        [newId('cl_'), req.user!.id, -n, 'redpack_send', pack.id, after.bal]);
      return pack;
    });
    res.json({ pack });
  } catch (e: any) {
    if (e.code === 'INSUFFICIENT') return res.status(400).json({ error: e.message });
    console.error('发红包失败:', e);
    res.status(500).json({ error: '发红包失败' });
  }
});

// 领取红包（禁言拦截 + 并发防超发 + 防重复领）
router.post('/chatroom/redpacks/:id/grab', async (req, res) => {
  const { muted } = await isMuted(req.user!.id, req.user!.role);
  if (muted) return res.status(403).json({ error: '你已被禁言，不能领红包' });
  const packId = req.params.id;

  try {
    const grab = await transaction(async () => {
      const pack = await get<any>('SELECT * FROM chat_redpacks WHERE id = ?', [packId]);
      if (!pack) { const err: any = new Error('红包不存在'); err.code = 'NOTFOUND'; throw err; }
      if (pack.status !== 'active') {
        const err: any = new Error(pack.status === 'expired' ? '红包已过期' : '红包已领完');
        err.code = 'DONE'; throw err;
      }
      if (new Date(pack.expired_at).getTime() < Date.now()) {
        // 过期：退回剩余
        await refundPack(pack);
        const err: any = new Error('红包已过期'); err.code = 'EXPIRED'; throw err;
      }
      // 防重复领：UNIQUE(pack_id, user_id)，先查
      const existed = await get('SELECT id FROM chat_redpack_grabs WHERE pack_id = ? AND user_id = ?', [packId, req.user!.id]);
      if (existed) { const err: any = new Error('你已经领过这个红包了'); err.code = 'DUPLICATE'; throw err; }
      // 计算本次领取金额（条件扣 remaining，防超发）
      let amount: number;
      if (pack.kind === 'equal') {
        amount = Math.floor(pack.total / pack.count);
        // 最后一份拿余数
        if (pack.remaining_count === 1) amount = pack.remaining;
        amount = Math.min(amount, pack.remaining);
      } else {
        // 拼手气：随机，最后一份拿剩余
        if (pack.remaining_count === 1) {
          amount = pack.remaining;
        } else {
          const avg = Math.floor(pack.remaining / pack.remaining_count) * 2;
          amount = Math.max(1, Math.floor(Math.random() * (avg - 1)) + 1);
          amount = Math.min(amount, pack.remaining - (pack.remaining_count - 1)); // 保证后面每人至少 1
        }
      }
      if (amount <= 0 || amount > pack.remaining) { const err: any = new Error('红包金额异常'); err.code = 'BAD'; throw err; }
      // 条件扣 remaining，防止并发超发
      const upd = await run('UPDATE chat_redpacks SET remaining = remaining - ?, remaining_count = remaining_count - 1 WHERE id = ? AND remaining >= ? AND remaining_count > 0 AND status = ?',
        [amount, packId, amount, 'active']);
      if (!upd || upd.changes === 0) { const err: any = new Error('手慢了，红包已被领完'); err.code = 'RACE'; throw err; }
      // 写领取记录
      await run('INSERT INTO chat_redpack_grabs (id, pack_id, user_id, amount) VALUES (?,?,?,?)',
        [newId('grab_'), packId, req.user!.id, amount]);
      // 给领取者加资产
      const col = pack.asset === 'chips' ? 'chips' : 'diamonds';
      await run(`UPDATE users SET ${col} = ${col} + ? WHERE id = ?`, [amount, req.user!.id]);
      const after = await get<any>(`SELECT ${col} as bal FROM users WHERE id = ?`, [req.user!.id]);
      const ledgerTable = pack.asset === 'chips' ? 'chip_ledger' : 'diamond_ledger';
      await run(`INSERT INTO ${ledgerTable} (id, user_id, change, reason, target_id, balance_after) VALUES (?,?,?,?,?,?)`,
        [newId('cl_'), req.user!.id, amount, 'redpack_grab', packId, after.bal]);
      // 领完则标记 finished
      const updated = await get<any>('SELECT remaining, remaining_count FROM chat_redpacks WHERE id = ?', [packId]);
      if (updated.remaining_count === 0) {
        await run("UPDATE chat_redpacks SET status = 'finished' WHERE id = ?", [packId]);
      }
      return { amount, asset: pack.asset };
    });
    res.json({ ok: true, ...grab });
  } catch (e: any) {
    if (e.code === 'NOTFOUND') return res.status(404).json({ error: e.message });
    if (['DONE', 'EXPIRED', 'DUPLICATE', 'RACE', 'BAD'].includes(e.code)) return res.status(400).json({ error: e.message });
    console.error('领红包失败:', e);
    res.status(500).json({ error: '领取失败' });
  }
});

// 过期退回（事务）
async function refundPack(pack: any) {
  if (pack.remaining <= 0 || pack.status !== 'active') return;
  await transaction(async () => {
    const fresh = await get<any>('SELECT * FROM chat_redpacks WHERE id = ?', [pack.id]);
    if (!fresh || fresh.remaining <= 0 || fresh.status !== 'active') return;
    // 退回给发送者
    const col = fresh.asset === 'chips' ? 'chips' : 'diamonds';
    await run(`UPDATE users SET ${col} = ${col} + ? WHERE id = ?`, [fresh.remaining, fresh.sender_id]);
    const after = await get<any>(`SELECT ${col} as bal FROM users WHERE id = ?`, [fresh.sender_id]);
    const ledgerTable = fresh.asset === 'chips' ? 'chip_ledger' : 'diamond_ledger';
    await run(`INSERT INTO ${ledgerTable} (id, user_id, change, reason, target_id, balance_after) VALUES (?,?,?,?,?,?)`,
      [newId('cl_'), fresh.sender_id, fresh.remaining, 'redpack_refund', fresh.id, after.bal]);
    await run("UPDATE chat_redpacks SET status = 'expired', remaining = 0 WHERE id = ?", [fresh.id]);
  });
}

// 过期红包自动退回（定时触发）
router.post('/chatroom/redpacks/expire-sweep', async (req, res) => {
  const n = await sweepExpiredRedpacks();
  res.json({ ok: true, refunded: n });
});

// 扫描并退回所有过期红包（供定时任务调用）
export async function sweepExpiredRedpacks(): Promise<number> {
  const expired = await all("SELECT * FROM chat_redpacks WHERE status = 'active' AND expired_at < ?", [new Date().toISOString()]);
  for (const pack of expired) {
    await refundPack(pack);
  }
  return expired.length;
}

// 查询红包（当前可抢 + 我的明细）
router.get('/chatroom/redpacks', async (req, res) => {
  const active = await all("SELECT * FROM chat_redpacks WHERE status = 'active' ORDER BY created_at DESC LIMIT 20");
  res.json({ active });
});

router.get('/chatroom/redpacks/:id', async (req, res) => {
  const pack = await get<any>('SELECT * FROM chat_redpacks WHERE id = ?', [req.params.id]);
  if (!pack) return res.status(404).json({ error: '红包不存在' });
  const grabs = await all('SELECT gr.*, u.nickname FROM chat_redpack_grabs gr LEFT JOIN users u ON u.id = gr.user_id WHERE gr.pack_id = ? ORDER BY gr.created_at ASC', [req.params.id]);
  res.json({ pack, grabs });
});

// ===== 钻石 =====
// 管理员发放钻石
router.post('/chatroom/diamonds/grant', adminRequired, async (req, res) => {
  const { targetNickname, amount } = req.body || {};
  const target = await get<any>('SELECT * FROM users WHERE nickname = ?', [(targetNickname || '').trim()]);
  if (!target) return res.status(404).json({ error: '玩家不存在' });
  const n = Math.floor(Number(amount));
  if (!Number.isFinite(n) || n <= 0 || n > 10000) return res.status(400).json({ error: '钻石数量无效' });
  await transaction(async () => {
    await run('UPDATE users SET diamonds = diamonds + ? WHERE id = ?', [n, target.id]);
    const after = await get<any>('SELECT diamonds FROM users WHERE id = ?', [target.id]);
    await run('INSERT INTO diamond_ledger (id, user_id, change, reason, target_id, balance_after) VALUES (?,?,?,?,?,?)',
      [newId('dl_'), target.id, n, 'admin_grant', '', after.diamonds]);
  });
  await logAction(req.user!.id, 'diamond_grant', 'user', target.id, `发放 ${n} 钻石给 ${target.nickname}`);
  res.json({ ok: true, amount: n, target: { id: target.id, nickname: target.nickname, diamonds: target.diamonds + n } });
});

// 兑换钻石 → 筹码（1 钻石 = 5000 筹码）
router.post('/chatroom/diamonds/exchange', async (req, res) => {
  const { muted } = await isMuted(req.user!.id, req.user!.role);
  if (muted) return res.status(403).json({ error: '你已被禁言，不能兑换' });
  const count = Math.floor(Number(req.body?.count));
  if (!Number.isFinite(count) || count <= 0) return res.status(400).json({ error: '兑换数量无效' });
  const chips = count * DIAMOND_CHIPS;
  try {
    await transaction(async () => {
      const user = await get<any>('SELECT diamonds FROM users WHERE id = ?', [req.user!.id]);
      if (user.diamonds < count) {
        const err: any = new Error('钻石不足'); err.code = 'INSUFFICIENT'; throw err;
      }
      const upd = await run('UPDATE users SET diamonds = diamonds - ? WHERE id = ? AND diamonds >= ?', [count, req.user!.id, count]);
      if (!upd || upd.changes === 0) { const err: any = new Error('钻石不足'); err.code = 'INSUFFICIENT'; throw err; }
      await run('UPDATE users SET chips = chips + ? WHERE id = ?', [chips, req.user!.id]);
      const after = await get<any>('SELECT chips, diamonds FROM users WHERE id = ?', [req.user!.id]);
      await run('INSERT INTO diamond_ledger (id, user_id, change, reason, target_id, balance_after) VALUES (?,?,?,?,?,?)',
        [newId('dl_'), req.user!.id, -count, 'exchange', '', after.diamonds]);
      await run('INSERT INTO chip_ledger (id, user_id, change, reason, target_id, balance_after) VALUES (?,?,?,?,?,?)',
        [newId('cl_'), req.user!.id, chips, 'diamond_exchange', '', after.chips]);
    });
    res.json({ ok: true, exchanged: count, chips });
  } catch (e: any) {
    if (e.code === 'INSUFFICIENT') return res.status(400).json({ error: '钻石不足' });
    res.status(500).json({ error: '兑换失败' });
  }
});

// 管理员查红包明细与流水
router.get('/chatroom/ledger', adminRequired, async (req, res) => {
  const chipLedger = await all(`SELECT cl.*, u.nickname FROM chip_ledger cl LEFT JOIN users u ON u.id = cl.user_id WHERE cl.reason LIKE 'redpack%' OR cl.reason = 'diamond_exchange' ORDER BY cl.created_at DESC LIMIT 200`);
  const diamondLedger = await all(`SELECT dl.*, u.nickname FROM diamond_ledger dl LEFT JOIN users u ON u.id = dl.user_id ORDER BY dl.created_at DESC LIMIT 200`);
  res.json({ chipLedger, diamondLedger });
});

// ===== 表情包 =====

// 9 个付费表情包（按用户提供的 9 张 emoji 面板截图划分）
export const EMOJI_PACKS = [
  { id: 'pack_classic', name: '经典笑脸', emojis: ['😀', '😁', '😂', '🤣', '😊', '😇', '🙂', '🙃', '😉', '😍', '🥰', '😘', '😋', '😛', '😜', '🤪', '😝', '🤑', '🤗', '🤭', '🤫', '🤔', '🤐', '😐', '😑', '😶', '😏', '😒'] },
  { id: 'pack_happy', name: '开心俏皮', emojis: ['😄', '😆', '😅', '😂', '🤣', '😇', '😍', '🥰', '😘', '😝', '😜', '🤪', '🥳', '😻', '💕', '💖', '💘', '✨', '🎉', '🎊'] },
  { id: 'pack_sad', name: '难过沮丧', emojis: ['😞', '😟', '😠', '😡', '🤬', '🤯', '😳', '🥵', '🥶', '😱', '😨', '😰', '😥', '😢', '😭', '😓', '😪', '😮‍💨', '😵', '😵‍💫', '🤕', '🤒', '💔', '😿'] },
  { id: 'pack_shocked', name: '惊讶焦虑', emojis: ['😬', '😮', '😲', '😧', '😦', '😯', '🥺', '😢', '🤯', '😱', '😳', '🥵', '😰', '🤕', '😵', '😵‍💫', '😨', '😰', '🙀', '🤯'] },
  { id: 'pack_weird', name: '搞怪状态', emojis: ['🤤', '😴', '😪', '😵', '🤢', '🤮', '🥴', '😷', '🤒', '🤕', '🥶', '🥵', '😮‍💨', '😵‍💫', '🥸', '🤡', '💩', '👺', '👹', '🤖'] },
  { id: 'pack_fantasy', name: '奇幻角色', emojis: ['💩', '👻', '💀', '☠️', '👽', '👾', '🤖', '🎃', '😺', '😸', '😹', '😻', '😼', '😽', '🙀', '😿', '😾', '🙌', '👏', '🤝', '👍', '👊'] },
  { id: 'pack_gesture', name: '手势动作', emojis: ['👊', '✌️', '🖐️', '✋', '🤙', '🤘', '🤞', '💪', '👋', '👆', '👇', '👈', '👉', '🫶', '🙏', '👏', '🤝', '👍', '👎', '✊'] },
  { id: 'pack_body', name: '身体部位', emojis: ['🖕', '✍️', '🙏', '👣', '🦵', '🦶', '🦾', '👄', '👅', '👂', '🦻', '👃', '👁️', '🦷', '🧠', '🫁', '❤️', '💋', '🫀', '👀'] },
  { id: 'pack_people', name: '人物头像', emojis: ['👶', '👧', '👦', '👩', '👨', '👵', '👴', '👱‍♀️', '👱‍♂️', '👰', '🤵', '🧔', '👩‍🦰', '👨‍🦱', '👩‍🦲', '👨‍🦳', '🧑‍🤝‍🧑', '👭', '👬', '👫'] },
];

// 初始化表情包种子数据（幂等）
async function seedEmojiPacks() {
  for (let i = 0; i < EMOJI_PACKS.length; i++) {
    const p = EMOJI_PACKS[i];
    const exist = await get('SELECT id FROM emoji_packs WHERE id = ?', [p.id]);
    if (!exist) {
      await run('INSERT INTO emoji_packs (id, name, emojis, price, sort_order) VALUES (?,?,?,?,?)',
        [p.id, p.name, JSON.stringify(p.emojis), 5000, i]);
    }
  }
}

// 列出表情包（含用户已购状态）
router.get('/chatroom/emoji-packs', async (req, res) => {
  await seedEmojiPacks();
  const packs = await all('SELECT id, name, emojis, price, sort_order FROM emoji_packs ORDER BY sort_order ASC');
  const ownedRows = await all('SELECT pack_id FROM user_emoji_packs WHERE user_id = ?', [req.user!.id]);
  const owned = new Set(ownedRows.map((r: any) => r.pack_id));
  res.json({
    packs: packs.map((p: any) => ({
      id: p.id, name: p.name, emojis: JSON.parse(p.emojis), price: p.price,
      owned: owned.has(p.id),
    })),
  });
});

// 购买表情包（扣 5000 筹码，事务）
router.post('/chatroom/emoji-packs/:packId/buy', async (req, res) => {
  const { muted } = await isMuted(req.user!.id, req.user!.role);
  if (muted) return res.status(403).json({ error: '你已被禁言，不能购买表情包' });
  const pack = await get<any>('SELECT * FROM emoji_packs WHERE id = ?', [req.params.packId]);
  if (!pack) return res.status(404).json({ error: '表情包不存在' });
  const owned = await get('SELECT user_id FROM user_emoji_packs WHERE user_id = ? AND pack_id = ?', [req.user!.id, pack.id]);
  if (owned) return res.status(400).json({ error: '你已经拥有这个表情包' });
  try {
    await transaction(async () => {
      const user = await get<any>('SELECT chips FROM users WHERE id = ?', [req.user!.id]);
      if (user.chips < pack.price) {
        const err: any = new Error('筹码不足'); err.code = 'INSUFFICIENT'; throw err;
      }
      const upd = await run('UPDATE users SET chips = chips - ? WHERE id = ? AND chips >= ?', [pack.price, req.user!.id, pack.price]);
      if (!upd || upd.changes === 0) { const err: any = new Error('筹码不足'); err.code = 'INSUFFICIENT'; throw err; }
      await run('INSERT INTO user_emoji_packs (user_id, pack_id) VALUES (?,?)', [req.user!.id, pack.id]);
      const after = await get<any>('SELECT chips FROM users WHERE id = ?', [req.user!.id]);
      await run('INSERT INTO chip_ledger (id, user_id, change, reason, target_id, balance_after) VALUES (?,?,?,?,?,?)',
        [newId('cl_'), req.user!.id, -pack.price, 'emoji_pack', pack.id, after.chips]);
    });
    res.json({ ok: true, packId: pack.id, price: pack.price });
  } catch (e: any) {
    if (e.code === 'INSUFFICIENT') return res.status(400).json({ error: `筹码不足，购买需 ${pack.price} 筹码` });
    res.status(500).json({ error: '购买失败' });
  }
});

// 一键购买所有表情包（扣 5 钻石，事务）
router.post('/chatroom/emoji-packs/buy-all', async (req, res) => {
  const { muted } = await isMuted(req.user!.id, req.user!.role);
  if (muted) return res.status(403).json({ error: '你已被禁言，不能购买表情包' });
  const ALL_COST_DIAMONDS = 5;
  try {
    await transaction(async () => {
      const user = await get<any>('SELECT diamonds FROM users WHERE id = ?', [req.user!.id]);
      if (user.diamonds < ALL_COST_DIAMONDS) {
        const err: any = new Error('钻石不足'); err.code = 'INSUFFICIENT'; throw err;
      }
      const upd = await run('UPDATE users SET diamonds = diamonds - ? WHERE id = ? AND diamonds >= ?', [ALL_COST_DIAMONDS, req.user!.id, ALL_COST_DIAMONDS]);
      if (!upd || upd.changes === 0) { const err: any = new Error('钻石不足'); err.code = 'INSUFFICIENT'; throw err; }
      // 把所有未拥有的表情包标记为已购
      const allPacks = await all('SELECT id FROM emoji_packs');
      for (const p of allPacks) {
        const owned = await get('SELECT user_id FROM user_emoji_packs WHERE user_id = ? AND pack_id = ?', [req.user!.id, p.id]);
        if (!owned) {
          await run('INSERT INTO user_emoji_packs (user_id, pack_id) VALUES (?,?)', [req.user!.id, p.id]);
        }
      }
      const after = await get<any>('SELECT diamonds FROM users WHERE id = ?', [req.user!.id]);
      await run('INSERT INTO diamond_ledger (id, user_id, change, reason, target_id, balance_after) VALUES (?,?,?,?,?,?)',
        [newId('dl_'), req.user!.id, -ALL_COST_DIAMONDS, 'emoji_pack_all', '', after.diamonds]);
    });
    res.json({ ok: true, costDiamonds: ALL_COST_DIAMONDS });
  } catch (e: any) {
    if (e.code === 'INSUFFICIENT') return res.status(400).json({ error: `钻石不足，一键购买需 ${ALL_COST_DIAMONDS} 钻石` });
    res.status(500).json({ error: '购买失败' });
  }
});

export default router;
