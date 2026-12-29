// 社区公告路由：系统更新日志 + 管理员公告
// 系统更新日志（system_updates 表）由开发者在改代码后追加一条；
// 管理员公告（admin_notice）由管理员在右下角社区公告入口编辑。
// 安全：系统更新内容中涉及"密码"、"钻石"的条目会被屏蔽，不返回给前端。
import { Router } from 'express';
import { authWithUser, adminRequired } from '../middleware/auth.js';
import { get, all, run, newId } from '../db/db.js';

const router = Router();

// 需要屏蔽的敏感关键词（系统更新内容包含这些词时整条屏蔽）
const BLOCKED_KEYWORDS = ['密码', '钻石'];

function isBlocked(content: string): boolean {
  return BLOCKED_KEYWORDS.some((k) => content.includes(k));
}

// 获取公告（登录用户可看）
router.get('/community/announcement', authWithUser, async (req, res) => {
  const rows = await all('SELECT id, content, updated_by, updated_at FROM community_announcements');
  const map: Record<string, any> = {};
  for (const r of rows) map[r.id] = r;
  const adminNotice = map['admin_notice']?.content || '';

  // 系统更新日志：按时间倒序，屏蔽含"密码"/"钻石"的条目
  const updates = await all('SELECT id, content, updated_by, created_at FROM system_updates ORDER BY created_at DESC');
  const systemUpdates = updates
    .filter((u: any) => !isBlocked(u.content || ''))
    .map((u: any) => ({
      id: u.id,
      content: u.content,
      createdAt: u.created_at,
    }));

  // 兼容旧字段：systemUpdate 取最新一条（未屏蔽的）
  const systemUpdate = systemUpdates[0]?.content || '欢迎来到狼王的服务器！';

  res.json({
    systemUpdate,
    systemUpdates,
    adminNotice,
    updatedAt: systemUpdates[0]?.createdAt || '',
  });
});

// 管理员编辑公告
// body: { type: 'system_update'|'admin_notice', content }
//   system_update → 追加一条更新日志（而非覆盖）
//   admin_notice  → 覆盖管理员公告
router.post('/community/announcement', authWithUser, adminRequired, async (req, res) => {
  const { type, content } = req.body || {};
  const t = type === 'system_update' ? 'system_update' : 'admin_notice';
  const c = String(content || '').slice(0, 5000);

  if (t === 'system_update') {
    // 追加系统更新日志
    await run(
      'INSERT INTO system_updates (id, content, updated_by) VALUES (?,?,?)',
      [newId('su_'), c, req.user!.id]
    );
  } else {
    // 覆盖管理员公告
    await run(
      `INSERT INTO community_announcements (id, content, updated_by, updated_at) VALUES (?,?,?,datetime('now'))
       ON CONFLICT(id) DO UPDATE SET content = ?, updated_by = ?, updated_at = datetime('now')`,
      [t, c, req.user!.id, c, req.user!.id]
    );
  }

  await run('INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)',
    [newId('a_'), req.user!.id, 'community_announcement', 'announcement', t, `编辑公告(${t})`]);
  res.json({ ok: true });
});

export default router;
