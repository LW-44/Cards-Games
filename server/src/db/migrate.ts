// 独立迁移脚本：npm run migrate
import { initDb } from './db.js';

async function main() {
  await initDb();
  console.log('✅ 数据库迁移完成');
  process.exit(0);
}

main().catch((e) => {
  console.error('❌ 迁移失败:', e);
  process.exit(1);
});
