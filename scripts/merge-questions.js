// 合并题库脚本：questions-structured.json（英文题目结构）+ explains-uX.js（中文翻译+白话解析）
// 输出：data/learning-space/business/questions-full.json（完整中英题库）
// 纯脚本提取，不逐题处理。
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = 'C:/Users/lyg67/WorkBuddy/2026-12-30-13-48-12';
const OUT = 'C:/Users/lyg67/WorkBuddy/2026-12-25-22-21-01/data/learning-space/business/questions-full.json';
// 同时输出到 client/public（随前端构建部署，服务重启/换设备不丢）
const OUT_PUBLIC = 'C:/Users/lyg67/WorkBuddy/2026-12-25-22-21-01/client/public/questions-full.json';

// 读取结构化题库
const structured = JSON.parse(fs.readFileSync(path.join(SRC, 'data/questions-structured.json'), 'utf8'));

// 读取白话解析（explains-u1~u5.js，格式 window.IB_EXPLAIN = { questionId: {...} }）
// 用 vm 执行 JS，拿到 window.IB_EXPLAIN 对象（避免 JSON.parse 对 JS 对象字面量的兼容问题）
const explains = {};
for (let i = 1; i <= 5; i++) {
  const file = path.join(SRC, `data/explains-u${i}.js`);
  if (!fs.existsSync(file)) continue;
  const code = fs.readFileSync(file, 'utf8');
  try {
    // 每个文件独立 sandbox；变量名可能是 IB_EXPLAIN / IB_EXPLAIN2 / ... IB_EXPLAIN5
    const sbox = { window: {} };
    vm.createContext(sbox);
    vm.runInContext(code, sbox, { filename: file });
    let obj = null;
    for (const k of Object.keys(sbox.window)) {
      if (/^IB_EXPLAIN\d*$/.test(k)) {
        obj = sbox.window[k];
        break;
      }
    }
    if (obj && typeof obj === 'object') Object.assign(explains, obj);
  } catch (e) {
    console.warn(`解析 ${file} 失败:`, e.message);
  }
}

// 合并：把 explains 的中文翻译+白话解析 填入题目
let total = 0;
for (const unit of structured.units || []) {
  for (const quiz of unit.quizzes || []) {
    for (const q of quiz.questions || []) {
      total++;
      const ex = explains[q.id];
      if (ex) {
        // 中文题干
        if (!q.prompt.zh && ex.zhPrompt) q.prompt.zh = ex.zhPrompt;
        // 中文选项
        if (ex.zhOptions && Array.isArray(ex.zhOptions)) {
          q.options.forEach((opt, idx) => {
            if (!opt.zh && ex.zhOptions[idx]) opt.zh = ex.zhOptions[idx];
          });
        }
        // 白话解析
        if (ex.explain) {
          q.plainExplain = q.plainExplain || { en: '', zh: '' };
          q.plainExplain.zh = ex.explain;
        }
        // 错因分析
        if (ex.whyWrong) {
          q.wrongReasons = q.wrongReasons || [];
          if (q.wrongReasons.length === 0) q.wrongReasons.push({ en: '', zh: ex.whyWrong });
        }
        // 提示
        if (ex.hint) {
          q.nextHint = q.nextHint || { en: '', zh: '' };
          q.nextHint.zh = ex.hint;
        }
      }
    }
  }
}

const out = {
  meta: {
    subject: 'IB Business Management',
    subjectId: 'business',
    version: '1.0',
    generatedAt: new Date().toISOString(),
    questionCount: total,
    unitCount: (structured.units || []).length,
  },
  units: structured.units,
};

fs.writeFileSync(OUT, JSON.stringify(out, null, 2), 'utf8');
fs.writeFileSync(OUT_PUBLIC, JSON.stringify(out, null, 2), 'utf8');
console.log(`✅ 合并完成：${total} 题`);
console.log(`   数据目录 → ${OUT}`);
console.log(`   前端资源 → ${OUT_PUBLIC}`);
console.log(`   白话解析覆盖：${Object.keys(explains).length} 题`);
