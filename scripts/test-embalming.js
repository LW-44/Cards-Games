// 《冰冷的她醒来之前》规则层单元测试（纯逻辑，不依赖网络/渲染）
// 验证：犯人不可主动打出、牌堆配置、终局判定优先级、怀疑负分归零等
const {
  buildDeck, getPlayerConfig, judgeEndgame, suspicionScore, canPlayActively, FULL_DECK_COUNT, ROLES,
} = require('../server/dist/game/rules/embalming.js');

let pass = 0, fail = 0;
function assert(name, cond) {
  if (cond) { pass++; console.log('  ✅', name); }
  else { fail++; console.log('  ❌', name); }
}

console.log('\n=== 1. 牌堆配置与目标值 ===');
console.log('全盒张数 =', FULL_DECK_COUNT);
assert('全盒 = 25 张', FULL_DECK_COUNT === 25);

for (const [n, size, target] of [[3, 18, 9], [4, 24, 8], [5, 25, 7], [6, 24, 12]]) {
  const cfg = getPlayerConfig(n);
  const deck = buildDeck(n);
  assert(`${n}人牌堆=${size}张`, deck.length === size);
  assert(`${n}人目标值=${target}`, cfg.target === target);
}

console.log('\n=== 2. 犯人牌不可主动打出 ===');
assert('犯人不能主动打出', canPlayActively('criminal') === false);
assert('学生会长可主动打出', canPlayActively('president') === true);
assert('外星人可主动打出', canPlayActively('alien') === true);
assert('归宅部可主动打出', canPlayActively('goHome') === true);

console.log('\n=== 3. 怀疑负分归零 ===');
assert('负分归0', suspicionScore(-5) === 0);
assert('0分归0', suspicionScore(0) === 0);
assert('正分保留', suspicionScore(7) === 7);

console.log('\n=== 4. 终局判定优先级 ===');
// ① 外星人被监禁 → 外星人胜（最高优先级）
let r = judgeEndgame({ alienImprisoned: true, infectedFailed: true, criminalImprisoned: true, reconcileSuccess: true, goHomePresent: true });
assert('①外星人被监禁→外星人胜（截胡所有人）', r.winner === 'alien');

// ② 感染者且调和失败 → 感染者胜（外星人没被监禁时）
r = judgeEndgame({ alienImprisoned: false, infectedFailed: true, criminalImprisoned: true, reconcileSuccess: false, goHomePresent: true });
assert('②感染者调和失败→感染者胜', r.winner === 'infected');

// ③ 犯人未被监禁 → 犯人胜
r = judgeEndgame({ alienImprisoned: false, infectedFailed: false, criminalImprisoned: false, reconcileSuccess: true, goHomePresent: true });
assert('③犯人未被监禁→犯人胜（即使调和已成功）', r.winner === 'criminal');

// ④ 调和成功 → 学生胜（前三者都不满足时）
r = judgeEndgame({ alienImprisoned: false, infectedFailed: false, criminalImprisoned: true, reconcileSuccess: true, goHomePresent: true });
assert('④调和成功→学生胜', r.winner === 'student');

// ⑤ 归宅部渔翁得利
r = judgeEndgame({ alienImprisoned: false, infectedFailed: false, criminalImprisoned: true, reconcileSuccess: false, goHomePresent: true });
assert('⑤归宅部渔翁得利', r.winner === 'goHome');

// ⑥ 无人达标 → 同归于尽
r = judgeEndgame({ alienImprisoned: false, infectedFailed: false, criminalImprisoned: true, reconcileSuccess: false, goHomePresent: false });
assert('⑥无人达标→同归于尽', r.winner === 'draw');

console.log('\n=== 5. 优先级截胡专项测试 ===');
// 调和成功 + 犯人未监禁：应该是犯人胜（③优先于④）
r = judgeEndgame({ alienImprisoned: false, infectedFailed: false, criminalImprisoned: false, reconcileSuccess: true, goHomePresent: false });
assert('调和成功但犯人未监禁→犯人胜（③截胡④）', r.winner === 'criminal');

// 外星人被监禁 + 感染者调和失败：外星人胜（①优先于②）
r = judgeEndgame({ alienImprisoned: true, infectedFailed: true, criminalImprisoned: true, reconcileSuccess: false, goHomePresent: false });
assert('外星人被监禁+感染者失败→外星人胜（①截胡②）', r.winner === 'alien');

console.log('\n=== 6. 角色清单核对 ===');
assert('共 13 种角色', ROLES.length === 13);
const byName = ROLES.map((r) => r.name);
assert('含学生会长', byName.includes('学生会长'));
assert('含犯人', byName.includes('犯人'));
assert('含外星人', byName.includes('外星人'));

console.log(`\n========== 结果：${pass} 通过，${fail} 失败 ==========`);
process.exit(fail > 0 ? 1 : 0);
