// 货币兑换路由：钻石 ↔ 筹码兑换 + 管理员发放钻石
// 从聊天房独立出来的"货币兑换"功能（1 钻石 = 5000 筹码）
import { Router } from 'express';
import { authWithUser, adminRequired, guestBlocked } from '../middleware/auth.js';
import { get, run, newId, transaction } from '../db/db.js';

const router = Router();
router.use(authWithUser);
router.use('/wallet', guestBlocked);

const DIAMOND_CHIPS = 5000; // 1 钻石 = 5000 筹码

async function logAction(userId: string, action: string, targetType: string, targetId: string, detail: string) {
  await run('INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)',
    [newId('a_'), userId, action, targetType, targetId, detail]);
}

// 兑换钻石 → 筹码（1 钻石 = 5000 筹码）
router.post('/wallet/exchange', async (req, res) => {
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

// 管理员发放钻石
router.post('/wallet/grant', adminRequired, async (req, res) => {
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

export default router;
