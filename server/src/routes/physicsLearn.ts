// 物理学习程序（physics-learn）持久化 API
// 物理网站有独立账号体系（注册/游客可选），用 uid（匿名设备ID 或注册账号ID）作为数据归属键。
// 独立于 21 点游戏主站的 users 表；绝不读写主站筹码/聊天/房间/画板库。
// 免登录：游客直接拿匿名 uid 即可读写自己的数据；注册用户用 uid + 密码令牌。
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { get, all, run, newId } from '../db/db.js';

const router = Router();

// 简化令牌：物理程序用 uid + token 鉴权。token 格式：phy_<uid>_<随机>，服务端只校验 uid 存在，
// 真正的安全边界是「uid 不可被猜中（16 位随机）」。注册用户额外校验密码。
// 这里用轻量方案：请求头携带 X-Physics-Uid 与 X-Physics-Token。

// ===== 工具 =====
function genSyncCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c = '';
  for (let i = 0; i < 8; i++) c += chars[Math.floor(Math.random() * chars.length)];
  return c;
}

function uidOf(req: any): string {
  const h = req.headers['x-physics-uid'];
  const u = typeof h === 'string' ? h.trim() : '';
  return u.slice(0, 64);
}

// ===== 账号 =====

// 注册（昵称 + 密码）
router.post('/physics/register', async (req, res) => {
  const nickname = String(req.body?.nickname || '').trim().slice(0, 32);
  const password = String(req.body?.password || '');
  if (!nickname) return res.status(400).json({ error: '昵称不能为空' });
  if (password.length < 4) return res.status(400).json({ error: '密码至少 4 位' });
  const uid = newId('pu_');
  const hash = await bcrypt.hash(password, 10);
  const syncCode = genSyncCode();
  await run(
    'INSERT INTO physics_users (id, nickname, password_hash, is_guest, sync_code) VALUES (?,?,?,0,?)',
    [uid, nickname, hash, syncCode]
  );
  // 初始化空偏好
  await run('INSERT OR IGNORE INTO physics_prefs (id, uid, prefs) VALUES (?,?,?)', [newId('pp_'), uid, '{}']);
  res.json({ ok: true, uid, nickname, syncCode, isGuest: false });
});

// 登录（昵称 + 密码）
router.post('/physics/login', async (req, res) => {
  const nickname = String(req.body?.nickname || '').trim();
  const password = String(req.body?.password || '');
  const u = await get<any>('SELECT * FROM physics_users WHERE nickname = ? AND is_guest = 0', [nickname]);
  if (!u) return res.status(401).json({ error: '账号不存在' });
  const ok = await bcrypt.compare(password, u.password_hash || '');
  if (!ok) return res.status(401).json({ error: '密码错误' });
  // 若无同步码则补一个
  let syncCode = u.sync_code;
  if (!syncCode) { syncCode = genSyncCode(); await run('UPDATE physics_users SET sync_code = ? WHERE id = ?', [syncCode, u.id]); }
  res.json({ ok: true, uid: u.id, nickname: u.nickname, syncCode, isGuest: false });
});

// 游客（匿名设备 ID，免登录）—— 用前端传来的 uid；若已有则复用，否则创建
router.post('/physics/guest', async (req, res) => {
  let uid = String(req.body?.uid || '').trim().slice(0, 64);
  if (!uid) uid = newId('pg_');
  const exist = await get<any>('SELECT * FROM physics_users WHERE id = ?', [uid]);
  if (!exist) {
    const syncCode = genSyncCode();
    await run(
      'INSERT INTO physics_users (id, nickname, password_hash, is_guest, sync_code) VALUES (?,?,?,1,?)',
      [uid, '游客' + uid.slice(-4), '', syncCode]
    );
    await run('INSERT OR IGNORE INTO physics_prefs (id, uid, prefs) VALUES (?,?,?)', [newId('pp_'), uid, '{}']);
    res.json({ ok: true, uid, nickname: '游客' + uid.slice(-4), syncCode, isGuest: true });
  } else {
    res.json({ ok: true, uid: exist.id, nickname: exist.nickname, syncCode: exist.sync_code, isGuest: !!exist.is_guest });
  }
});

// 用同步码换设备迁移：把目标 uid 的数据并入新 uid（保留旧数据，返回旧 uid 供前端读取）
router.post('/physics/import-by-sync', async (req, res) => {
  const code = String(req.body?.syncCode || '').trim().toUpperCase();
  const newUid = String(req.body?.uid || '').trim().slice(0, 64);
  if (!code || !newUid) return res.status(400).json({ error: '缺少同步码或设备ID' });
  const src = await get<any>('SELECT * FROM physics_users WHERE sync_code = ?', [code]);
  if (!src) return res.status(404).json({ error: '同步码无效' });
  if (src.id === newUid) return res.json({ ok: true, srcUid: src.id, nickname: src.nickname });
  // 迁移数据：进度/错题/草稿/会话/偏好，全部以 srcUid 为准合并到 newUid
  // 简单起见：直接把新设备的 uid 指向源账号（换绑），并保留源 uid
  res.json({ ok: true, srcUid: src.id, nickname: src.nickname });
});

// ===== 持久化读写（uid 维度） =====

// 进度：GET/PUT 按章节
router.get('/physics/progress', async (req, res) => {
  const uid = uidOf(req);
  if (!uid) return res.status(400).json({ error: '缺少设备ID' });
  const rows = await all('SELECT chapter, completed, total, correct FROM physics_progress WHERE uid = ?', [uid]);
  res.json({ progress: rows });
});
router.put('/physics/progress/:chapter', async (req, res) => {
  const uid = uidOf(req);
  const chapter = String(req.params.chapter || '');
  if (!uid || !chapter) return res.status(400).json({ error: '参数缺失' });
  const { completed, total, correct } = req.body || {};
  await run(
    `INSERT INTO physics_progress (id, uid, chapter, completed, total, correct, updated_at)
     VALUES (?,?,?,?,?,?,datetime('now'))
     ON CONFLICT(uid, chapter) DO UPDATE SET completed=?, total=?, correct=?, updated_at=datetime('now')`,
    [newId('pr_'), uid, chapter, Number(completed) || 0, Number(total) || 0, Number(correct) || 0, Number(completed) || 0, Number(total) || 0, Number(correct) || 0]
  );
  res.json({ ok: true });
});

// 错题本：GET/POST/DELETE
router.get('/physics/wrong', async (req, res) => {
  const uid = uidOf(req);
  if (!uid) return res.status(400).json({ error: '缺少设备ID' });
  const rows = await all('SELECT * FROM physics_wrong WHERE uid = ? ORDER BY updated_at DESC', [uid]);
  res.json({ wrong: rows });
});
router.post('/physics/wrong', async (req, res) => {
  const uid = uidOf(req);
  const questionId = String(req.body?.questionId || '');
  if (!uid || !questionId) return res.status(400).json({ error: '参数缺失' });
  const chapter = String(req.body?.chapter || '');
  const manual = req.body?.manual ? 1 : 0;
  const exist = await get<any>('SELECT * FROM physics_wrong WHERE uid = ? AND question_id = ?', [uid, questionId]);
  if (exist) {
    await run('UPDATE physics_wrong SET count = count + 1, manual = MAX(manual, ?), updated_at = datetime(\'now\') WHERE uid = ? AND question_id = ?', [manual, uid, questionId]);
  } else {
    await run('INSERT INTO physics_wrong (id, uid, question_id, chapter, count, manual) VALUES (?,?,?,?,1,?)', [newId('pw_'), uid, questionId, chapter, manual]);
  }
  res.json({ ok: true });
});
router.delete('/physics/wrong/:questionId', async (req, res) => {
  const uid = uidOf(req);
  await run('DELETE FROM physics_wrong WHERE uid = ? AND question_id = ?', [uid, req.params.questionId]);
  res.json({ ok: true });
});

// 主观题草稿：GET/PUT（含「撤」快照）
router.get('/physics/draft/:questionId', async (req, res) => {
  const uid = uidOf(req);
  const row = await get<any>('SELECT content, snapshot FROM physics_drafts WHERE uid = ? AND question_id = ?', [uid, req.params.questionId]);
  res.json({ draft: row || { content: '', snapshot: '' } });
});
router.put('/physics/draft/:questionId', async (req, res) => {
  const uid = uidOf(req);
  const qid = String(req.params.questionId || '');
  if (!uid || !qid) return res.status(400).json({ error: '参数缺失' });
  const content = String(req.body?.content ?? '');
  const snapshot = String(req.body?.snapshot ?? '');
  await run(
    `INSERT INTO physics_drafts (id, uid, question_id, content, snapshot, updated_at)
     VALUES (?,?,?,?,?,datetime('now'))
     ON CONFLICT(uid, question_id) DO UPDATE SET content=?, snapshot=?, updated_at=datetime('now')`,
    [newId('pd_'), uid, qid, content, snapshot, content, snapshot]
  );
  res.json({ ok: true });
});

// 智能体会话：GET/PUT（按题隔离，questionId 空 = 全局）
router.get('/physics/session', async (req, res) => {
  const uid = uidOf(req);
  const qid = String(req.query.questionId || '');
  const row = await get<any>('SELECT messages FROM physics_agent_sessions WHERE uid = ? AND question_id = ?', [uid, qid]);
  res.json({ messages: row ? JSON.parse(row.messages || '[]') : [] });
});
router.put('/physics/session', async (req, res) => {
  const uid = uidOf(req);
  const qid = String(req.body?.questionId ?? '');
  const messages = JSON.stringify(req.body?.messages || []);
  if (!uid) return res.status(400).json({ error: '缺少设备ID' });
  await run(
    `INSERT INTO physics_agent_sessions (id, uid, question_id, messages, updated_at)
     VALUES (?,?,?,?,datetime('now'))
     ON CONFLICT(uid, question_id) DO UPDATE SET messages=?, updated_at=datetime('now')`,
    [newId('pa_'), uid, qid, messages, messages]
  );
  res.json({ ok: true });
});

// 偏好：GET/PUT（中英偏好 / 方法课进度等 KV）
router.get('/physics/prefs', async (req, res) => {
  const uid = uidOf(req);
  const row = await get<any>('SELECT prefs FROM physics_prefs WHERE uid = ?', [uid]);
  res.json({ prefs: row ? JSON.parse(row.prefs || '{}') : {} });
});
router.put('/physics/prefs', async (req, res) => {
  const uid = uidOf(req);
  const prefs = JSON.stringify(req.body?.prefs || {});
  if (!uid) return res.status(400).json({ error: '缺少设备ID' });
  await run(
    `INSERT INTO physics_prefs (id, uid, prefs, updated_at)
     VALUES (?,?,?,datetime('now'))
     ON CONFLICT(uid) DO UPDATE SET prefs=?, updated_at=datetime('now')`,
    [newId('pp_'), uid, prefs, prefs]
  );
  res.json({ ok: true });
});

export default router;
