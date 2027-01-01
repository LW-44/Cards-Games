// 物理学习程序登记脚本：把 physics-learn 注册到 ls_programs 表 + 将 physics 学科置为 active
// 幂等：已存在则更新；不删除其它程序/资料。
import { initDb, run, get, newId } from '../server/src/db/db.js';

const PROGRAM = {
  subject_id: 'physics',
  name: 'IB Physics Hub · 物理学习网站',
  entry_path: 'programs/physics-learn/index.html',
  version: '1.0.0',
  category: '2-测试网站',
  importer_nickname: 'WorkBuddy 自动化导入',
};

async function main() {
  await initDb();
  // 1. 物理学科置为 active
  const subject = await get('SELECT id FROM ls_subjects WHERE id = ?', ['physics']);
  if (subject) {
    await run("UPDATE ls_subjects SET status = 'active' WHERE id = ?", ['physics']);
    console.log('✅ physics 学科已置为 active');
  } else {
    await run('INSERT INTO ls_subjects (id, name, sort_order, status) VALUES (?,?,?,?)', ['physics', '物理', 4, 'active']);
    console.log('✅ 已创建 physics 学科');
  }
  // 2. 登记程序（幂等）
  const exist = await get('SELECT id FROM ls_programs WHERE subject_id = ? AND entry_path = ?', [PROGRAM.subject_id, PROGRAM.entry_path]);
  if (exist) {
    await run('UPDATE ls_programs SET name = ?, version = ?, status = ?, updated_at = datetime(\'now\') WHERE id = ?', [PROGRAM.name, PROGRAM.version, 'enabled', exist.id]);
    console.log('✅ 程序已更新（已存在）:', exist.id);
  } else {
    const id = newId('lpr_');
    await run('INSERT INTO ls_programs (id, subject_id, name, entry_path, version, category, importer_nickname, status) VALUES (?,?,?,?,?,?,?,?)',
      [id, PROGRAM.subject_id, PROGRAM.name, PROGRAM.entry_path, PROGRAM.version, PROGRAM.category, PROGRAM.importer_nickname, 'enabled']);
    console.log('✅ 程序已登记:', id);
  }
  // 3. 审计日志
  await run('INSERT INTO audit_logs (id, user_id, action, target_type, target_id, detail) VALUES (?,?,?,?,?,?)',
    [newId('a_'), '', 'ls_program_register', 'program', PROGRAM.entry_path, `登记物理学习程序 ${PROGRAM.name} v${PROGRAM.version}`]);
  console.log('✅ 审计日志已记录');
  process.exit(0);
}

main().catch((e) => { console.error('登记失败:', e); process.exit(1); });
