// Bug 留言箱路由：提交/查看/批注/修复/奖励 + 附件上传
// 复用原用户体系、筹码账本（users.chips + chip_ledger）、钻石账本（users.diamonds + diamond_ledger）、审计日志（audit_logs）。
import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { authWithUser, adminRequired, guestBlocked } from '../middleware/auth.js';
import { get, all, run, newId, transaction } from '../db/db.js';

const router = Router();
router.use(authWithUser);
router.use('/bugbox', guestBlocked); // 游客不能使用留言箱

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 上传目录：项目根/data/uploads（编译后 server/dist/routes -> 项目根；tsx 运行时 server/src/routes -> 项目根）
const UPLOAD_DIR = path.resolve(__dirname, '../../..', 'data', 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const MAX_FILES = 3;                 // 每个 Bug 最多 3 个附件
const MAX_SIZE = 5 * 1024 * 1024;    // 单文件 5MB
const ALLOWED_EXT = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.pdf'];

// ===== 附件上传（multer） =====
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${Date.now()}-${newId('')}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_SIZE, files: MAX_FILES },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXT.includes(ext)) {
      return cb(new Error('不支持的文件类型，仅支持 jpg/png/gif/webp/pdf'));
    }
    cb(null, true);
  },
});

// 上传附件（返回路径数组）
router.post('/bugbox/upload', (req, res) => {
  upload.array('files', MAX_FILES)(req, res, (err: any) => {
    if (err) {
      return res.status(400).json({ error: err.message || '上传失败' });
    }
    const files = (req.files as Express.Multer.File[]) || [];
    if (files.length === 0) return res.status(400).json({ error: '未收到文件' });
    const paths = files.map((f) => `/uploads/${f.filename}`);
    res.json({ ok: true, paths });
  });
});

// 静态托管上传文件（在 index.ts 中配置 /uploads 静态目录）

// ===== 提交 Bug 留言 =====
router.post('/bugbox/reports', async (req, res) => {
  const title = String(req.body?.title || '').trim();
  const description = String(req.body?.description || '').trim();
  const reproSteps = String(req.body?.repro_steps || '').trim();
  let attachments: string[] = [];
  try {
    const parsed = JSON.parse(req.body?.attachments || '[]');
    if (Array.isArray(parsed)) attachments = parsed.map((p) => String(p)).filter(Boolean).slice(0, MAX_FILES);
  } catch { attachments = []; }

  if (!title) return res.status(400).json({ error: '标题不能为空' });
  if (!description) return res.status(400).json({ error: '详细描述不能为空' });

  const id = newId('bug_');
  await run(
    'INSERT INTO bug_reports (id, title, description, repro_steps, attachments, author_id, author_nickname) VALUES (?,?,?,?,?,?,?)',
    [id, title.slice(0, 200), description.slice(0, 5000), reproSteps.slice(0, 2000), JSON.stringify(attachments), req.user!.id, req.user!.nickname]
  );
  res.json({ ok: true, id });
});

// ===== 留言列表 =====
router.get('/bugbox/reports', async (req, res) => {
  const rows = await all(
    `SELECT r.id, r.title, r.author_id, r.author_nickname, r.status, r.created_at,
            (SELECT COUNT(*) FROM bug_comments c WHERE c.bug_id = r.id) as comment_count
     FROM bug_reports r ORDER BY r.created_at DESC, r.id DESC`
  );
  res.json({ reports: rows });
});

// ===== 我的留言 =====
router.get('/bugbox/mine', async (req, res) => {
  const rows = await all(
    `SELECT r.*, (SELECT COUNT(*) FROM bug_comments c WHERE c.bug_id = r.id) as comment_count
     FROM bug_reports r WHERE r.author_id = ? ORDER BY r.created_at DESC, r.id DESC`,
    [req.user!.id]
  );
  res.json({ reports: rows });
});

// ===== 留言详情（含批注 + 奖励记录） =====
router.get('/bugbox/reports/:id', async (req, res) => {
  const bug = await get<any>('SELECT * FROM bug_reports WHERE id = ?', [req.params.id]);
  if (!bug) return res.status(404).json({ error: '留言不存在' });
  const comments = await all('SELECT * FROM bug_comments WHERE bug_id = ? ORDER BY created_at ASC, id ASC', [req.params.id]);
  const rewards = await all('SELECT * FROM bug_rewards WHERE bug_id = ? ORDER BY created_at ASC, id ASC', [req.params.id]);
  res.json({ bug, comments, rewards });
});

// ===== 管理员批注 + 改状态 =====
router.post('/bugbox/reports/:id/comment', adminRequired, async (req, res) => {
  const bug = await get<any>('SELECT * FROM bug_reports WHERE id = ?', [req.params.id]);
  if (!bug) return res.status(404).json({ error: '留言不存在' });

  const content = String(req.body?.content || '').trim();
  const newStatus = String(req.body?.status || '').trim();
  const VALID_STATUS = ['pending', 'processing', 'fixed', 'rejected', 'rewarded'];
  if (!VALID_STATUS.includes(newStatus)) return res.status(400).json({ error: '无效的状态' });

  await transaction(async () => {
    await run(
      'INSERT INTO bug_comments (id, bug_id, admin_id, admin_nickname, content, status_from, status_to) VALUES (?,?,?,?,?,?,?)',
      [newId('bc_'), bug.id, req.user!.id, req.user!.nickname, content.slice(0, 2000), bug.status, newStatus]
    );
    await run('UPDATE bug_reports SET status = ? WHERE id = ?', [newStatus, bug.id]);
  });

  await run('INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)',
    [newId('a_'), req.user!.id, 'bug_comment', 'bug', bug.id, `批注并改状态 ${bug.status}→${newStatus}`]);
  res.json({ ok: true });
});

// ===== 管理员发奖励（原子 + 幂等） =====
router.post('/bugbox/reports/:id/reward', adminRequired, async (req, res) => {
  const bug = await get<any>('SELECT * FROM bug_reports WHERE id = ?', [req.params.id]);
  if (!bug) return res.status(404).json({ error: '留言不存在' });

  const asset = String(req.body?.asset || '');
  const amount = Math.floor(Number(req.body?.amount));
  const confirmAppend = !!req.body?.confirmAppend; // 已发过奖励时的二次确认

  if (asset !== 'chips' && asset !== 'diamonds') return res.status(400).json({ error: '奖励类型无效' });
  if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: '奖励数量必须为正整数' });

  // 前置校验：必须已标记"已修复"（或已奖励）
  if (bug.status !== 'fixed' && bug.status !== 'rewarded') {
    return res.status(400).json({ error: '该 Bug 尚未标记「已修复」，不能发奖励' });
  }

  // 幂等键：bug_id + asset + 该类型已发次数（第 N 次）
  const existing = await all('SELECT COUNT(*) as c FROM bug_rewards WHERE bug_id = ? AND asset = ?', [bug.id, asset]);
  const seq = (existing[0]?.c || 0) + 1;
  const idempotencyKey = `${bug.id}:${asset}:${seq}`;

  // 已发过奖励（同一类型）需二次确认
  const anyReward = await get<any>('SELECT COUNT(*) as c FROM bug_rewards WHERE bug_id = ?', [bug.id]);
  if (anyReward?.c > 0 && !confirmAppend) {
    return res.status(409).json({ error: '该留言已发放过奖励，再次发放将追加新记录，请二次确认', alreadyRewarded: true });
  }

  try {
    await transaction(async () => {
      // 校验领取人存在
      const recipient = await get<any>('SELECT id FROM users WHERE id = ?', [bug.author_id]);
      if (!recipient) { const e: any = new Error('领取人不存在'); e.code = 'NO_RECIPIENT'; throw e; }

      // 幂等：若该键已存在，则视为重复请求，直接跳过（不重复加钱）
      const dup = await get('SELECT id FROM bug_rewards WHERE idempotency_key = ?', [idempotencyKey]);
      if (dup) { const e: any = new Error('重复请求'); e.code = 'DUPLICATE'; throw e; }

      // 更新余额 + 写流水
      if (asset === 'chips') {
        await run('UPDATE users SET chips = chips + ? WHERE id = ?', [amount, bug.author_id]);
        const after = await get<any>('SELECT chips FROM users WHERE id = ?', [bug.author_id]);
        await run('INSERT INTO chip_ledger (id, user_id, change, reason, target_id, balance_after) VALUES (?,?,?,?,?,?)',
          [newId('cl_'), bug.author_id, amount, 'bug_reward', bug.id, after.chips]);
      } else {
        await run('UPDATE users SET diamonds = diamonds + ? WHERE id = ?', [amount, bug.author_id]);
        const after = await get<any>('SELECT diamonds FROM users WHERE id = ?', [bug.author_id]);
        await run('INSERT INTO diamond_ledger (id, user_id, change, reason, target_id, balance_after) VALUES (?,?,?,?,?,?)',
          [newId('dl_'), bug.author_id, amount, 'bug_reward', bug.id, after.diamonds]);
      }

      // 写奖励记录
      await run(
        'INSERT INTO bug_rewards (id, bug_id, recipient_id, admin_id, admin_nickname, asset, amount, idempotency_key) VALUES (?,?,?,?,?,?,?,?)',
        [newId('br_'), bug.id, bug.author_id, req.user!.id, req.user!.nickname, asset, amount, idempotencyKey]
      );

      // 标记状态为"已奖励"
      await run('UPDATE bug_reports SET status = ? WHERE id = ?', ['rewarded', bug.id]);
    });
  } catch (e: any) {
    if (e.code === 'DUPLICATE') return res.status(409).json({ error: '奖励已发放，请勿重复操作' });
    if (e.code === 'NO_RECIPIENT') return res.status(400).json({ error: '领取人不存在' });
    // 唯一键冲突兜底（并发双击）
    if (String(e?.message || '').includes('UNIQUE')) return res.status(409).json({ error: '奖励已发放，请勿重复操作' });
    throw e;
  }

  await run('INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)',
    [newId('a_'), req.user!.id, 'bug_reward', 'bug', bug.id, `发放奖励 ${asset} +${amount} 给 ${bug.author_nickname}`]);
  res.json({ ok: true, asset, amount, recipientId: bug.author_id });
});

// ===== 管理员查看全部奖励明细 =====
router.get('/bugbox/rewards', adminRequired, async (req, res) => {
  const rewards = await all(
    `SELECT r.*, u.nickname as recipient_nickname FROM bug_rewards r LEFT JOIN users u ON u.id = r.recipient_id ORDER BY r.created_at DESC, r.id DESC`
  );
  res.json({ rewards });
});

// ===== 管理员删除留言 =====
router.delete('/bugbox/reports/:id', adminRequired, async (req, res) => {
  const bug = await get('SELECT id FROM bug_reports WHERE id = ?', [req.params.id]);
  if (!bug) return res.status(404).json({ error: '留言不存在' });
  await run('DELETE FROM bug_comments WHERE bug_id = ?', [req.params.id]);
  await run('DELETE FROM bug_rewards WHERE bug_id = ?', [req.params.id]);
  await run('DELETE FROM bug_reports WHERE id = ?', [req.params.id]);
  await run('INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)',
    [newId('a_'), req.user!.id, 'bug_delete', 'bug', req.params.id, '删除留言']);
  res.json({ ok: true });
});

export default router;
