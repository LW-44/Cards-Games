// 学习空间路由：学科 / 程序 / 资料 / 做题进度 / 错题本
// 复用原用户体系；登录才能做题；管理员可管理程序与资料。
import { Router } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { authWithUser, adminRequired, guestBlocked } from '../middleware/auth.js';
import { get, all, run, newId } from '../db/db.js';

const router = Router();
router.use(authWithUser);
router.use('/learning-space', guestBlocked); // 游客不能进入学习空间

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 学习空间文件根目录：项目根/data/learning-space
const LS_ROOT = path.resolve(__dirname, '../../..', 'data', 'learning-space');

// 默认六学科（可扩展；status=developing 表示"开发中"）
// business 与 physics 已搭建内容，标记 active；其余待开发。
const DEFAULT_SUBJECTS = [
  { id: 'business', name: '商管', status: 'active' },
  { id: 'physics', name: '物理', status: 'active' },
  { id: 'chinese', name: '语文', status: 'developing' },
  { id: 'math', name: '数学', status: 'developing' },
  { id: 'english', name: '英语', status: 'developing' },
  { id: 'economics', name: '经济', status: 'developing' },
];

// 启动时确保默认学科已写入（惰性：首次请求时补齐）
// - 默认 active 的学科（business/physics）：强制同步为 active，保证线上/本地一致
// - 默认 developing 的学科：仅不存在时插入，已存在则保留（允许管理员手动开启后不被覆盖回 developing）
async function ensureSubjects() {
  for (let i = 0; i < DEFAULT_SUBJECTS.length; i++) {
    const s = DEFAULT_SUBJECTS[i];
    if (s.status === 'active') {
      await run(
        `INSERT INTO ls_subjects (id, name, sort_order, status) VALUES (?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, sort_order = excluded.sort_order, status = excluded.status`,
        [s.id, s.name, i, s.status]
      );
    } else {
      await run(
        `INSERT INTO ls_subjects (id, name, sort_order, status) VALUES (?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, sort_order = excluded.sort_order`,
        [s.id, s.name, i, s.status]
      );
    }
  }
}

// ===== 学科列表 =====
router.get('/learning-space/subjects', async (req, res) => {
  await ensureSubjects();
  const subjects = await all('SELECT * FROM ls_subjects ORDER BY sort_order ASC');
  res.json({ subjects });
});

// ===== 资料列表（按学科，所有登录用户可看已启用） =====
router.get('/learning-space/:subjectId/materials', async (req, res) => {
  const materials = await all(
    'SELECT id, subject_id, name, path, size, type, category, status, created_at FROM ls_materials WHERE subject_id = ? AND status = ? ORDER BY created_at ASC',
    [req.params.subjectId, 'enabled']
  );
  res.json({ materials });
});

// ===== 程序列表（按学科） =====
router.get('/learning-space/:subjectId/programs', async (req, res) => {
  const programs = await all(
    'SELECT * FROM ls_programs WHERE subject_id = ? AND status = ? ORDER BY created_at ASC',
    [req.params.subjectId, 'enabled']
  );
  res.json({ programs });
});

// ===== 做题进度 =====
router.get('/learning-space/progress', async (req, res) => {
  const rows = await all('SELECT quiz_id, completed, total, correct FROM ls_progress WHERE user_id = ?', [req.user!.id]);
  res.json({ progress: rows });
});

router.put('/learning-space/progress/:quizId', async (req, res) => {
  const { completed, total, correct } = req.body || {};
  const subjectId = String(req.body?.subjectId || 'business');
  await run(
    `INSERT INTO ls_progress (id, user_id, subject_id, quiz_id, completed, total, correct, updated_at)
     VALUES (?,?,?,?,?,?,?,datetime('now'))
     ON CONFLICT(user_id, quiz_id) DO UPDATE SET completed=?, total=?, correct=?, updated_at=datetime('now')`,
    [newId('lp_'), req.user!.id, subjectId, req.params.quizId, Number(completed) || 0, Number(total) || 0, Number(correct) || 0, Number(completed) || 0, Number(total) || 0, Number(correct) || 0]
  );
  res.json({ ok: true });
});

// ===== 错题本 =====
router.get('/learning-space/wrong', async (req, res) => {
  const rows = await all('SELECT * FROM ls_wrong WHERE user_id = ? ORDER BY created_at DESC', [req.user!.id]);
  res.json({ wrong: rows });
});

router.post('/learning-space/wrong', async (req, res) => {
  const { questionId, subjectId, chosen } = req.body || {};
  if (!questionId) return res.status(400).json({ error: '缺少题目ID' });
  await run(
    `INSERT INTO ls_wrong (id, user_id, subject_id, question_id, chosen)
     VALUES (?,?,?,?,?)
     ON CONFLICT(user_id, question_id) DO UPDATE SET chosen = ?`,
    [newId('lw_'), req.user!.id, String(subjectId || 'business'), questionId, Number(chosen) ?? -1, Number(chosen) ?? -1]
  );
  res.json({ ok: true });
});

router.delete('/learning-space/wrong/:questionId', async (req, res) => {
  await run('DELETE FROM ls_wrong WHERE user_id = ? AND question_id = ?', [req.user!.id, req.params.questionId]);
  res.json({ ok: true });
});

// ===== 管理员：资料导入（登记 manifest） =====
router.post('/learning-space/materials/import', adminRequired, async (req, res) => {
  const { subjectId, files } = req.body || {};
  if (!subjectId || !Array.isArray(files) || files.length === 0) return res.status(400).json({ error: '参数缺失' });
  let count = 0;
  for (const f of files) {
    const name = String(f.name || '').trim();
    const relPath = String(f.path || '').trim();
    if (!name || !relPath) continue;
    await run(
      'INSERT INTO ls_materials (id, subject_id, name, path, size, type, category, importer_id, importer_nickname, status) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [newId('lm_'), subjectId, name, relPath, Number(f.size) || 0, String(f.type || ''), String(f.category || '3-讲解教学'), req.user!.id, req.user!.nickname, 'enabled']
    );
    count++;
  }
  await run('INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)',
    [newId('a_'), req.user!.id, 'ls_material_import', 'subject', subjectId, `导入 ${count} 份资料`]);
  res.json({ ok: true, count });
});

// ===== 管理员：资料启停/删除 =====
router.post('/learning-space/materials/:id/toggle', adminRequired, async (req, res) => {
  const m = await get('SELECT status FROM ls_materials WHERE id = ?', [req.params.id]);
  if (!m) return res.status(404).json({ error: '资料不存在' });
  const next = m.status === 'enabled' ? 'disabled' : 'enabled';
  await run('UPDATE ls_materials SET status = ? WHERE id = ?', [next, req.params.id]);
  res.json({ ok: true, status: next });
});

router.delete('/learning-space/materials/:id', adminRequired, async (req, res) => {
  await run('DELETE FROM ls_materials WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
});

// ===== 管理员：查看全部程序（含停用） =====
router.get('/learning-space/admin/programs', adminRequired, async (req, res) => {
  const programs = await all('SELECT * FROM ls_programs ORDER BY created_at ASC');
  res.json({ programs });
});

// ===== 管理员：程序登记（注册） =====
router.post('/learning-space/programs/register', adminRequired, async (req, res) => {
  const { subjectId, name, entryPath, version, category } = req.body || {};
  if (!subjectId || !name || !entryPath) return res.status(400).json({ error: '缺少 subjectId/name/entryPath' });
  const id = newId('lpr_');
  await run(
    'INSERT INTO ls_programs (id, subject_id, name, entry_path, version, category, importer_id, importer_nickname, status) VALUES (?,?,?,?,?,?,?,?,?)',
    [id, subjectId, String(name).slice(0, 64), String(entryPath).slice(0, 255), String(version || '1.0.0'), String(category || '2-测试网站'), req.user!.id, req.user!.nickname, 'enabled']
  );
  await run('INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)',
    [newId('a_'), req.user!.id, 'ls_program_register', 'subject', subjectId, `登记程序 ${name}`]);
  res.json({ ok: true, id, entryPath, version: String(version || '1.0.0') });
});

// ===== 管理员：程序启停 =====
router.post('/learning-space/programs/:id/toggle', adminRequired, async (req, res) => {
  const p = await get('SELECT status FROM ls_programs WHERE id = ?', [req.params.id]);
  if (!p) return res.status(404).json({ error: '程序不存在' });
  const next = p.status === 'enabled' ? 'disabled' : 'enabled';
  await run('UPDATE ls_programs SET status = ?, updated_at = datetime(\'now\') WHERE id = ?', [next, req.params.id]);
  await run('INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)',
    [newId('a_'), req.user!.id, next === 'enabled' ? 'ls_program_enable' : 'ls_program_disable', 'program', req.params.id, `程序状态改为 ${next}`]);
  res.json({ ok: true, status: next });
});

// ===== 管理员：程序删除 =====
router.delete('/learning-space/programs/:id', adminRequired, async (req, res) => {
  await run('DELETE FROM ls_programs WHERE id = ?', [req.params.id]);
  await run('INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)',
    [newId('a_'), req.user!.id, 'ls_program_delete', 'program', req.params.id, '删除程序']);
  res.json({ ok: true });
});

// 导出 LS_ROOT 供 index.ts 静态托管
export const learningSpaceRoot = LS_ROOT;
export default router;
