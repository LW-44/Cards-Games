// 共创画板路由：笔迹/文字/贴图/图层/封禁 + 贴图扣费事务 + 作者隔离校验
import { Router } from 'express';
import { authWithUser, adminRequired, guestBlocked } from '../middleware/auth.js';
import { get, all, run, newId, transaction } from '../db/db.js';

const router = Router();
router.use(authWithUser);
router.use('/canvas', guestBlocked);

const STICKER_COST = 500; // 贴图消耗筹码

// 判断用户是否被禁画
async function isBanBlocked(userId: string): Promise<boolean> {
  const row = await get<any>('SELECT banned FROM canvas_ban WHERE user_id = ?', [userId]);
  return !!row && !!row.banned;
}

// 记录越权/审计日志
async function logAction(userId: string, action: string, targetType: string, targetId: string, detail: string) {
  await run(
    'INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)',
    [newId('a_'), userId, action, targetType, targetId, detail]
  );
}

// 判断是否管理员
function isAdmin(req: any): boolean {
  return req.user?.role === 'admin';
}

// ===== 全量画布状态（进入画板时一次性加载） =====
router.get('/canvas/state', async (req, res) => {
  const [strokes, texts, stickers, layers, banRow] = await Promise.all([
    all('SELECT * FROM canvas_strokes ORDER BY created_at ASC'),
    all('SELECT * FROM canvas_texts ORDER BY created_at ASC'),
    all('SELECT * FROM canvas_stickers ORDER BY created_at ASC'),
    all('SELECT * FROM canvas_layers ORDER BY sort_order ASC'),
    get<any>('SELECT banned FROM canvas_ban WHERE user_id = ?', [req.user!.id]),
  ]);
  res.json({
    strokes,
    texts,
    stickers,
    layers,
    myBanned: !!banRow && !!banRow.banned,
    isAdmin: isAdmin(req),
  });
});

// ===== 图层 =====
router.get('/canvas/layers', async (req, res) => {
  res.json({ layers: await all('SELECT * FROM canvas_layers ORDER BY sort_order ASC') });
});

router.post('/canvas/layers', async (req, res) => {
  if (await isBanBlocked(req.user!.id)) return res.status(403).json({ error: '你已被禁止绘画' });
  const { name } = req.body || {};
  const order = await get<any>('SELECT COALESCE(MAX(sort_order),0) as m FROM canvas_layers');
  const layer = {
    id: newId('layer_'),
    author_id: req.user!.id,
    name: (name || '图层').slice(0, 30),
    sort_order: (order?.m || 0) + 1,
  };
  await run('INSERT INTO canvas_layers (id, author_id, name, sort_order) VALUES (?,?,?,?)', [layer.id, layer.author_id, layer.name, layer.sort_order]);
  res.json({ layer });
});

router.patch('/canvas/layers/:id', async (req, res) => {
  const layer = await get<any>('SELECT * FROM canvas_layers WHERE id = ?', [req.params.id]);
  if (!layer) return res.status(404).json({ error: '图层不存在' });
  // 普通用户只能改自己的图层；管理员可改任意
  if (layer.author_id !== req.user!.id && !isAdmin(req)) {
    await logAction(req.user!.id, 'canvas_layer_forbidden', 'layer', req.params.id, `越权修改他人图层`);
    return res.status(403).json({ error: '不能修改他人的图层' });
  }
  const { name, visible, locked, sort_order } = req.body || {};
  const updates: any = {};
  if (name !== undefined) updates.name = String(name).slice(0, 30);
  if (visible !== undefined) updates.visible = visible ? 1 : 0;
  if (locked !== undefined) updates.locked = locked ? 1 : 0;
  if (sort_order !== undefined) updates.sort_order = Number(sort_order);
  if (Object.keys(updates).length === 0) return res.status(400).json({ error: '无有效更新' });
  const sets = Object.keys(updates).map((k) => `${k} = ?`).join(', ');
  await run(`UPDATE canvas_layers SET ${sets} WHERE id = ?`, [...Object.values(updates), req.params.id]);
  res.json({ ok: true });
});

// ===== 笔迹 =====
router.post('/canvas/strokes', async (req, res) => {
  if (await isBanBlocked(req.user!.id)) return res.status(403).json({ error: '你已被禁止绘画' });
  const { brush_type, color, width, opacity, points, layer_id } = req.body || {};
  if (!Array.isArray(points) || points.length === 0) return res.status(400).json({ error: '笔迹点无效' });
  const stroke = {
    id: newId('stroke_'),
    author_id: req.user!.id,
    layer_id: layer_id || 'default',
    brush_type: ['pen', 'soft', 'spray', 'eraser', 'line', 'rect', 'ellipse', 'arrow'].includes(brush_type) ? brush_type : 'pen',
    color: String(color || '#000000'),
    width: Number(width) || 4,
    opacity: Number(opacity) ?? 1,
    points: JSON.stringify(points),
  };
  await run(
    'INSERT INTO canvas_strokes (id, author_id, layer_id, brush_type, color, width, opacity, points) VALUES (?,?,?,?,?,?,?,?)',
    [stroke.id, stroke.author_id, stroke.layer_id, stroke.brush_type, stroke.color, stroke.width, stroke.opacity, stroke.points]
  );
  res.json({ stroke });
});

// 擦除笔迹：作者隔离（作者本人或管理员）
router.delete('/canvas/strokes/:id', async (req, res) => {
  const stroke = await get<any>('SELECT * FROM canvas_strokes WHERE id = ?', [req.params.id]);
  if (!stroke) return res.status(404).json({ error: '笔迹不存在' });
  if (stroke.author_id !== req.user!.id && !isAdmin(req)) {
    await logAction(req.user!.id, 'canvas_erase_forbidden', 'stroke', req.params.id, `越权擦除他人笔迹`);
    return res.status(403).json({ error: '不能擦除他人的笔迹' });
  }
  await run('DELETE FROM canvas_strokes WHERE id = ?', [req.params.id]);
  await logAction(req.user!.id, 'canvas_erase', 'stroke', req.params.id, `${req.user!.nickname} 擦除了 ${stroke.author_id} 的笔迹`);
  res.json({ ok: true });
});

// 查询笔迹作者归属（只读，不修改内容）。
// 权限：普通用户只能查自己的笔迹；管理员可查任意。
router.get('/canvas/strokes/:id/owner', async (req, res) => {
  const stroke = await get<any>('SELECT * FROM canvas_strokes WHERE id = ?', [req.params.id]);
  if (!stroke) return res.status(404).json({ error: '笔迹不存在' });
  if (stroke.author_id !== req.user!.id && !isAdmin(req)) {
    await logAction(req.user!.id, 'canvas_owner_forbidden', 'stroke', req.params.id, `越权查询他人笔迹作者`);
    return res.status(403).json({ error: '无权查看他人笔迹的作者信息' });
  }
  // 查作者用户名
  const author = await get<any>('SELECT nickname FROM users WHERE id = ?', [stroke.author_id]);
  res.json({
    id: stroke.id,
    authorId: stroke.author_id,
    authorName: author?.nickname || '未知',
    createdAt: stroke.created_at,
    layerId: stroke.layer_id,
    brushType: stroke.brush_type,
    color: stroke.color,
    width: stroke.width,
  });
});

// ===== 文字 =====
router.post('/canvas/texts', async (req, res) => {
  if (await isBanBlocked(req.user!.id)) return res.status(403).json({ error: '你已被禁止绘画' });
  const { x, y, content, font, color, layer_id } = req.body || {};
  const text = {
    id: newId('text_'),
    author_id: req.user!.id,
    layer_id: layer_id || 'default',
    x: Number(x) || 0,
    y: Number(y) || 0,
    content: String(content || '').slice(0, 500),
    font: String(font || '32px sans-serif').slice(0, 100),
    color: String(color || '#000000'),
  };
  await run('INSERT INTO canvas_texts (id, author_id, layer_id, x, y, content, font, color) VALUES (?,?,?,?,?,?,?,?)',
    [text.id, text.author_id, text.layer_id, text.x, text.y, text.content, text.font, text.color]);
  res.json({ text });
});

router.patch('/canvas/texts/:id', async (req, res) => {
  const text = await get<any>('SELECT * FROM canvas_texts WHERE id = ?', [req.params.id]);
  if (!text) return res.status(404).json({ error: '文字不存在' });
  if (text.author_id !== req.user!.id && !isAdmin(req)) {
    await logAction(req.user!.id, 'canvas_text_forbidden', 'text', req.params.id, `越权修改他人文字`);
    return res.status(403).json({ error: '不能修改他人的文字' });
  }
  const { x, y, content, font, color } = req.body || {};
  const updates: any = {};
  if (x !== undefined) updates.x = Number(x);
  if (y !== undefined) updates.y = Number(y);
  if (content !== undefined) updates.content = String(content).slice(0, 500);
  if (font !== undefined) updates.font = String(font).slice(0, 100);
  if (color !== undefined) updates.color = String(color);
  if (Object.keys(updates).length === 0) return res.status(400).json({ error: '无有效更新' });
  const sets = Object.keys(updates).map((k) => `${k} = ?`).join(', ');
  await run(`UPDATE canvas_texts SET ${sets} WHERE id = ?`, [...Object.values(updates), req.params.id]);
  res.json({ ok: true });
});

router.delete('/canvas/texts/:id', async (req, res) => {
  const text = await get<any>('SELECT * FROM canvas_texts WHERE id = ?', [req.params.id]);
  if (!text) return res.status(404).json({ error: '文字不存在' });
  if (text.author_id !== req.user!.id && !isAdmin(req)) {
    await logAction(req.user!.id, 'canvas_text_forbidden', 'text', req.params.id, `越权删除他人文字`);
    return res.status(403).json({ error: '不能删除他人的文字' });
  }
  await run('DELETE FROM canvas_texts WHERE id = ?', [req.params.id]);
  res.json({ ok: true });
});

// ===== 贴图（扣费 500 筹码，事务原子化） =====
router.post('/canvas/stickers', async (req, res) => {
  if (await isBanBlocked(req.user!.id)) return res.status(403).json({ error: '你已被禁止绘画' });
  const { image_url, x, y, scale, rotation, layer_id } = req.body || {};
  if (!image_url) return res.status(400).json({ error: '缺少贴图图片' });

  try {
    const result = await transaction(async () => {
      // 1. 校验余额（行级：先查再条件扣，防止并发超额）
      const user = await get<any>('SELECT chips FROM users WHERE id = ?', [req.user!.id]);
      if (!user || user.chips < STICKER_COST) {
        const err: any = new Error('筹码不足，贴图需 500 筹码');
        err.code = 'INSUFFICIENT';
        throw err;
      }
      // 2. 条件扣费（WHERE chips >= 500，防止并发下扣成负数）
      const upd = await run('UPDATE users SET chips = chips - ? WHERE id = ? AND chips >= ?', [STICKER_COST, req.user!.id, STICKER_COST]);
      if (!upd || upd.changes === 0) {
        const err: any = new Error('筹码不足，贴图需 500 筹码');
        err.code = 'INSUFFICIENT';
        throw err;
      }
      // 3. 写入贴图
      const sticker = {
        id: newId('sticker_'),
        author_id: req.user!.id,
        layer_id: layer_id || 'default',
        image_url,
        x: Number(x) || 0,
        y: Number(y) || 0,
        scale: Number(scale) || 1,
        rotation: Number(rotation) || 0,
        cost: STICKER_COST,
      };
      await run('INSERT INTO canvas_stickers (id, author_id, layer_id, image_url, x, y, scale, rotation, cost) VALUES (?,?,?,?,?,?,?,?,?)',
        [sticker.id, sticker.author_id, sticker.layer_id, sticker.image_url, sticker.x, sticker.y, sticker.scale, sticker.rotation, sticker.cost]);
      // 4. 记录流水
      const after = await get<any>('SELECT chips FROM users WHERE id = ?', [req.user!.id]);
      await run('INSERT INTO chip_ledger (id, user_id, change, reason, target_id, balance_after) VALUES (?,?,?,?,?,?)',
        [newId('cl_'), req.user!.id, -STICKER_COST, 'sticker', sticker.id, after.chips]);
      return sticker;
    });
    res.json({ sticker: result });
  } catch (e: any) {
    if (e.code === 'INSUFFICIENT') return res.status(400).json({ error: '筹码不足，贴图需 500 筹码' });
    console.error('贴图事务失败:', e);
    res.status(500).json({ error: '贴图失败' });
  }
});

// ===== 封禁（管理员） =====
router.get('/canvas/bans', adminRequired, async (req, res) => {
  const bans = await all(`SELECT cb.*, u.nickname, u.chips FROM canvas_ban cb LEFT JOIN users u ON u.id = cb.user_id`);
  res.json({ bans });
});

router.post('/canvas/bans/:userId', adminRequired, async (req, res) => {
  const { banned } = req.body || {};
  const target = await get('SELECT id FROM users WHERE id = ?', [req.params.userId]);
  if (!target) return res.status(404).json({ error: '用户不存在' });
  await run(
    `INSERT INTO canvas_ban (user_id, banned, by_admin) VALUES (?,?,?)
     ON CONFLICT(user_id) DO UPDATE SET banned = ?, by_admin = ?`,
    [req.params.userId, banned ? 1 : 0, req.user!.id, banned ? 1 : 0, req.user!.id]
  );
  await logAction(req.user!.id, banned ? 'canvas_ban' : 'canvas_unban', 'user', req.params.userId, `${banned ? '禁止绘画' : '解除禁画'} 用户 ${req.params.userId}`);
  res.json({ ok: true });
});

// ===== 筹码流水（管理员可查） =====
router.get('/canvas/ledger', adminRequired, async (req, res) => {
  const ledger = await all(`SELECT cl.*, u.nickname FROM chip_ledger cl LEFT JOIN users u ON u.id = cl.user_id ORDER BY cl.created_at DESC LIMIT 500`);
  res.json({ ledger });
});

export default router;
