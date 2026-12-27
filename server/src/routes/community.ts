// 社区公告路由：系统更新公告 + 管理员公告
// 系统更新公告（system_update）由开发者在改代码后总结写入；
// 管理员公告（admin_notice）由管理员在右下角社区公告入口编辑。
import { Router } from 'express';
import { authWithUser, adminRequired } from '../middleware/auth.js';
import { get, all, run, newId } from '../db/db.js';

const router = Router();

// 获取公告（登录用户可看；也允许未登录查看？——按需求玩家进入社区时弹出，用 authWithUser）
router.get('/community/announcement', authWithUser, async (req, res) => {
  const rows = await all('SELECT id, content, updated_by, updated_at FROM community_announcements');
  const map: Record<string, any> = {};
  for (const r of rows) map[r.id] = r;
  // 默认值
  const systemUpdate = map['system_update']?.content || '欢迎来到狼王的服务器！';
  const adminNotice = map['admin_notice']?.content || '';
  res.json({
    systemUpdate,
    adminNotice,
    updatedAt: map['system_update']?.updated_at || '',
  });
});

// 管理员编辑公告（body: { type: 'system_update'|'admin_notice', content }）
// 注意：system_update 通常由开发者维护，但管理员也可更新 admin_notice。
// 这里放开：admin 可编辑 admin_notice；system_update 也允许 admin 编辑（如需严格可限制）。
router.post('/community/announcement', authWithUser, adminRequired, async (req, res) => {
  const { type, content } = req.body || {};
  const t = type === 'system_update' ? 'system_update' : 'admin_notice';
  const c = String(content || '').slice(0, 5000);
  await run(
    `INSERT INTO community_announcements (id, content, updated_by, updated_at) VALUES (?,?,?,datetime('now'))
     ON CONFLICT(id) DO UPDATE SET content = ?, updated_by = ?, updated_at = datetime('now')`,
    [t, c, req.user!.id, c, req.user!.id]
  );
  await run('INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)',
    [newId('a_'), req.user!.id, 'community_announcement', 'announcement', t, `编辑公告(${t})`]);
  res.json({ ok: true });
});

export default router;
