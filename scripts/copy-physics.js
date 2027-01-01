// 把"物理网站-已打包搬运"干净复制到学习空间 physics-learn 目录
// 排除嵌套冗余目录（js/js、data/teach/teach），先备份现有目录
const fs = require('fs');
const path = require('path');

const SRC = 'C:/Users/lyg67/Desktop/physics/交付产物';
const DEST = 'C:/Users/lyg67/WorkBuddy/2026-12-25-22-21-01/data/learning-space/programs/physics-learn';

// 1. 定位源目录（避免中文命令行编码问题，用 readdirSync 动态找）
const srcItems = fs.readdirSync(SRC);
const srcDir = srcItems.find((f) => fs.statSync(path.join(SRC, f)).isDirectory() && f.includes('已打包搬运'));
if (!srcDir) {
  console.error('❌ 未找到"已打包搬运"目录');
  process.exit(1);
}
const srcRoot = path.join(SRC, srcDir);
console.log('源目录:', srcRoot);

// 2. 备份现有 physics-learn
const bak = DEST + '.bak.' + Date.now();
if (fs.existsSync(DEST)) {
  fs.cpSync(DEST, bak, { recursive: true });
  console.log('✅ 已备份现有目录 →', bak);
}

// 3. 清空并重建目标目录（干净覆盖）
fs.rmSync(DEST, { recursive: true, force: true });
fs.mkdirSync(DEST, { recursive: true });

// 4. 复制：跳过嵌套冗余目录 js/js 和 data/*/teach 内的嵌套 teach
const SKIP_DIRS = new Set(); // 相对路径中，若遇到名为 "js" 的目录在 js/ 下，或 "teach" 在 teach/ 下，跳过

function copyDir(from, to, relPath) {
  const items = fs.readdirSync(from);
  for (const f of items) {
    const srcP = path.join(from, f);
    const dstP = path.join(to, f);
    const st = fs.statSync(srcP);
    // 跳过嵌套冗余：js/js、data/teach/teach、以及更深的 js/js/js
    if (st.isDirectory()) {
      const parts = relPath.split('/').filter(Boolean);
      const parentName = parts[parts.length - 1] || '';
      // 如果父目录名 == 子目录名 且是 js 或 teach，说明是嵌套重复
      if (parentName === f && (f === 'js' || f === 'teach')) {
        console.log('  ⏭️ 跳过嵌套冗余目录:', relPath + '/' + f);
        continue;
      }
      fs.mkdirSync(dstP, { recursive: true });
      copyDir(srcP, dstP, relPath + '/' + f);
    } else {
      fs.copyFileSync(srcP, dstP);
    }
  }
}

copyDir(srcRoot, DEST, '');

// 5. 统计复制结果
function countFiles(dir) {
  let c = 0;
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    c += fs.statSync(p).isDirectory() ? countFiles(p) : 1;
  }
  return c;
}

const total = countFiles(DEST);
console.log('\n✅ 复制完成，共', total, '个文件');

// 6. 自检：确认关键文件都在正确位置
const checks = [
  'index.html',
  'styles.css',
  'program-manifest.json',
  'js/main.js',
  'js/math.js',
  'js/teach-anim.js',
  'js/teach-engine.js',
  'js/teach-ui.js',
  'js/agent.js',
  'js/calculator.js',
  'js/cloud-sync.js',
  'js/identity.js',
  'data/bank.js',
  'data/physics_data.js',
  'data/knowledge.js',
  'data/logo.png',
];
let ok = true;
console.log('\n=== 自检关键文件 ===');
for (const c of checks) {
  const exists = fs.existsSync(path.join(DEST, c));
  if (!exists) ok = false;
  console.log((exists ? '  ✅' : '  ❌') + ' ' + c);
}

// 确认嵌套冗余已清除
const nestJs = fs.existsSync(path.join(DEST, 'js', 'js'));
const nestTeach = fs.existsSync(path.join(DEST, 'data', 'teach', 'teach'));
console.log('\n嵌套冗余目录: js/js=' + (nestJs ? '仍存在' : '已清除') + ', data/teach/teach=' + (nestTeach ? '仍存在' : '已清除'));

console.log(ok && !nestJs && !nestTeach ? '\n🎉 自检通过' : '\n⚠️ 自检发现问题，请检查');
