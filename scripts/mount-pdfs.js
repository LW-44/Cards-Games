// PDF 资料挂载脚本：把 Desktop/BM 的 PDF 复制到学习空间商管/3-讲解教学目录，生成 manifest.json
// 纯脚本复制，不读 PDF 内容。
const fs = require('fs');
const path = require('path');

const SRC_DIR = 'C:/Users/lyg67/Desktop/BM';
const OUT_DIR = 'C:/Users/lyg67/WorkBuddy/2026-12-25-22-21-01/data/learning-space/business/materials';

if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

const files = fs.readdirSync(SRC_DIR).filter((f) => f.toLowerCase().endsWith('.pdf'));
const manifest = { subject_id: 'business', category: '3-讲解教学', generatedAt: new Date().toISOString(), files: [] };

let copied = 0;
for (const f of files) {
  const src = path.join(SRC_DIR, f);
  const dest = path.join(OUT_DIR, f);
  try {
    fs.copyFileSync(src, dest);
    const stat = fs.statSync(dest);
    manifest.files.push({
      name: f,
      path: 'business/materials/' + f,
      size: stat.size,
      type: 'pdf',
      category: '3-讲解教学',
    });
    copied++;
  } catch (e) {
    console.warn(`复制 ${f} 失败:`, e.message);
  }
}

fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
console.log(`✅ 复制完成：${copied}/${files.length} 个 PDF`);
console.log(`   manifest → ${OUT_DIR}/manifest.json`);
console.log(`   总大小：${(manifest.files.reduce((s, x) => s + x.size, 0) / 1024 / 1024).toFixed(1)} MB`);
