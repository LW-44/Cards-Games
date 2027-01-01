// 修复学习空间数据：补全六学科 + 登记商管 PDF 资料到 ls_materials 表
// 原因：ls_subjects 表只剩 physics 一条（商管等丢失），ls_materials 表为空导致"讲解教学"无资料。
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = path.resolve(__dirname, '..', 'data', 'blackjack.db');
const LS_ROOT = path.resolve(__dirname, '..', 'data', 'learning-space');

const db = new DatabaseSync(DB_PATH);

// 1. 补全六学科
const SUBJECTS = [
  { id: 'business', name: '商管', sort_order: 0, status: 'active' },
  { id: 'physics', name: '物理', sort_order: 1, status: 'active' },
  { id: 'chinese', name: '语文', sort_order: 2, status: 'developing' },
  { id: 'math', name: '数学', sort_order: 3, status: 'developing' },
  { id: 'english', name: '英语', sort_order: 4, status: 'developing' },
  { id: 'economics', name: '经济', sort_order: 5, status: 'developing' },
];

for (const s of SUBJECTS) {
  db.prepare(
    `INSERT INTO ls_subjects (id, name, sort_order, status) VALUES (?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET name = excluded.name, sort_order = excluded.sort_order`
  ).run(s.id, s.name, s.sort_order, s.status);
}
console.log('✅ 六学科已补全');

// 2. 登记商管 PDF 资料到 ls_materials
function newId(prefix) {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

const manifestPath = path.join(LS_ROOT, 'business', 'materials', 'manifest.json');
let imported = 0;
if (fs.existsSync(manifestPath)) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const files = manifest.files || [];

  // 先清空商管旧资料记录（幂等重导）
  db.prepare(`DELETE FROM ls_materials WHERE subject_id = 'business'`).run();

  const insertStmt = db.prepare(
    `INSERT OR REPLACE INTO ls_materials (id, subject_id, name, path, size, type, category, importer_id, importer_nickname, status)
     VALUES (?,?,?,?,?,?,?,?,?,?)`
  );

  for (const f of files) {
    // 幂等 ID：基于完整 path 用 crypto 哈希生成稳定 ID，避免重复导入和碰撞
    const hash = require('crypto').createHash('md5').update(f.path).digest('hex').slice(0, 24);
    const stableId = 'lm_biz_' + hash;
    insertStmt.run(stableId, 'business', f.name, f.path, f.size, f.type, f.category || '3-讲解教学', 'system', '系统导入', 'enabled');
    imported++;
  }
  console.log(`✅ 商管资料已登记：${imported} 份 PDF`);
} else {
  console.warn('⚠️ 未找到 manifest.json，跳过资料登记');
}

// 3. 校验结果
const subjects = db.prepare(`SELECT id, name, status FROM ls_subjects ORDER BY sort_order`).all();
console.log('\n=== 学科现状 ===');
for (const s of subjects) console.log(`  ${s.id.padEnd(12)} ${s.name.padEnd(6)} ${s.status}`);

const matCount = db.prepare(`SELECT subject_id, count(*) c FROM ls_materials GROUP BY subject_id`).all();
console.log('\n=== 资料登记 ===');
for (const m of matCount) console.log(`  ${m.subject_id}: ${m.c} 份`);

db.close();
console.log('\n✅ 修复完成');
