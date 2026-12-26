// 欢乐斗地主核心引擎：出牌校验 + 牌型识别
// 独立于 21 点，纯函数，服务端权威调用

export interface DdzCard {
  suit: string;
  rank: string; // '3'..'10','J','Q','K','A','2','小王','大王'
}

// 点数大小（3 最小，大王最大）
export const DDZ_RANK_ORDER: Record<string, number> = {
  '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9,
  '10': 10, 'J': 11, 'Q': 12, 'K': 13, 'A': 14, '2': 15,
  '小王': 16, '大王': 17,
};

export interface DdzPattern {
  type: string; // 牌型名
  mainRank: number; // 主点数（用于同类型比较）
  length: number; // 张数
}

// 识别一组牌的牌型；非法返回 null
export function identifyPattern(cards: DdzCard[]): DdzPattern | null {
  if (cards.length === 0) return null;
  const ranks = cards.map((c) => DDZ_RANK_ORDER[c.rank]);
  ranks.sort((a, b) => a - b);
  const n = ranks.length;

  // 王炸
  if (n === 2 && ranks[0] === 16 && ranks[1] === 17) {
    return { type: 'rocket', mainRank: 17, length: 2 };
  }

  // 统计点数
  const cnt = new Map<number, number>();
  for (const r of ranks) cnt.set(r, (cnt.get(r) || 0) + 1);
  const counts = [...cnt.values()];
  const uniqRanks = [...cnt.keys()].sort((a, b) => a - b);

  // 炸弹（四张同点）
  if (n === 4 && counts.length === 1 && counts[0] === 4) {
    return { type: 'bomb', mainRank: uniqRanks[0], length: 4 };
  }

  // 单张
  if (n === 1) return { type: 'single', mainRank: ranks[0], length: 1 };

  // 对子
  if (n === 2 && counts.length === 1 && counts[0] === 2) {
    return { type: 'pair', mainRank: ranks[0], length: 2 };
  }

  // 三张
  if (n === 3 && counts.length === 1 && counts[0] === 3) {
    return { type: 'triple', mainRank: ranks[0], length: 3 };
  }

  // 三带一（3+1）
  if (n === 4 && counts.includes(3) && counts.includes(1)) {
    const main = [...cnt.entries()].find((e) => e[1] === 3)![0];
    return { type: 'triple1', mainRank: main, length: 4 };
  }

  // 三带一对（3+2）
  if (n === 5 && counts.includes(3) && counts.includes(2)) {
    const main = [...cnt.entries()].find((e) => e[1] === 3)![0];
    return { type: 'triple2', mainRank: main, length: 5 };
  }

  // 顺子（≥5 张连续，范围 3~A，即 rank 3~14）
  if (n >= 5 && counts.every((c) => c === 1) && isConsecutive(uniqRanks) && uniqRanks[uniqRanks.length - 1] <= 14) {
    return { type: 'straight', mainRank: uniqRanks[uniqRanks.length - 1], length: n };
  }

  // 连对（≥3 对连续，范围 3~A）
  if (n >= 6 && n % 2 === 0 && counts.every((c) => c === 2) && isConsecutive(uniqRanks) && uniqRanks[uniqRanks.length - 1] <= 14) {
    return { type: 'pairChain', mainRank: uniqRanks[uniqRanks.length - 1], length: n };
  }

  // 飞机不带（≥2 组连续三张，范围 3~A）
  if (n >= 6 && n % 3 === 0 && counts.every((c) => c === 3) && isConsecutive(uniqRanks) && uniqRanks[uniqRanks.length - 1] <= 14) {
    return { type: 'plane', mainRank: uniqRanks[uniqRanks.length - 1], length: n };
  }

  // 飞机带单（连续三张 + 等量单张）
  const planeWithSingles = detectPlaneWithKickers(cards, 'single');
  if (planeWithSingles) return planeWithSingles;

  // 飞机带对（连续三张 + 等量对子）
  const planeWithPairs = detectPlaneWithKickers(cards, 'pair');
  if (planeWithPairs) return planeWithPairs;

  // 四带二（4 张 + 2 张单牌）
  if (n === 6 && counts.includes(4)) {
    const main = [...cnt.entries()].find((e) => e[1] === 4)![0];
    return { type: 'four2', mainRank: main, length: 6 };
  }

  // 四带两对（4 张 + 两个对子）
  if (n === 8 && counts.includes(4) && counts.filter((c) => c === 2).length === 2) {
    const main = [...cnt.entries()].find((e) => e[1] === 4)![0];
    return { type: 'four2pair', mainRank: main, length: 8 };
  }

  return null;
}

function isConsecutive(uniq: number[]): boolean {
  for (let i = 1; i < uniq.length; i++) {
    if (uniq[i] - uniq[i - 1] !== 1) return false;
  }
  return true;
}

// 检测飞机带单/带对
function detectPlaneWithKickers(cards: DdzCard[], kickerType: 'single' | 'pair'): DdzPattern | null {
  const ranks = cards.map((c) => DDZ_RANK_ORDER[c.rank]);
  const cnt = new Map<number, number>();
  for (const r of ranks) cnt.set(r, (cnt.get(r) || 0) + 1);
  const tripleRanks: number[] = [];
  for (const [r, c] of cnt) if (c >= 3) tripleRanks.push(r);
  if (tripleRanks.length < 2) return null;
  tripleRanks.sort((a, b) => a - b);
  // 找连续的飞机主体
  for (let i = 0; i < tripleRanks.length; i++) {
    let j = i;
    while (j + 1 < tripleRanks.length && tripleRanks[j + 1] - tripleRanks[j] === 1) j++;
    const planeLen = j - i + 1;
    if (planeLen >= 2) {
      const tripleCards = planeLen * 3;
      const kickerCards = cards.length - tripleCards;
      if (kickerType === 'single' && kickerCards === planeLen) {
        // 带的单牌不能是飞机主体里的牌，且不能和飞机点数重复（简化：校验总数）
        return { type: 'planeSingle', mainRank: tripleRanks[j], length: cards.length };
      }
      if (kickerType === 'pair' && kickerCards === planeLen * 2) {
        // 带的对子：剩余应正好是 planeLen 个对子
        return { type: 'planePair', mainRank: tripleRanks[j], length: cards.length };
      }
    }
  }
  return null;
}

// 判断 last 牌能否被 current 牌压住
// 返回 true 表示 current 合法且能压住 last；last 为 null 表示 current 是首出
export function canBeat(current: DdzCard[], last: DdzCard[] | null): { ok: boolean; reason?: string } {
  const cur = identifyPattern(current);
  if (!cur) return { ok: false, reason: '不是合法牌型' };

  if (!last || last.length === 0) {
    return { ok: true }; // 首出，任意合法牌型
  }

  const lastPat = identifyPattern(last);
  if (!lastPat) return { ok: false, reason: '上家牌型异常' };

  // 王炸压一切
  if (cur.type === 'rocket') return { ok: true };
  // 炸弹压非炸弹（王炸除外，已处理）
  if (cur.type === 'bomb') {
    if (lastPat.type === 'rocket') return { ok: false, reason: '王炸无法被压' };
    if (lastPat.type === 'bomb') {
      return cur.mainRank > lastPat.mainRank ? { ok: true } : { ok: false, reason: '炸弹不够大' };
    }
    return { ok: true }; // 炸弹压非炸弹
  }

  // 非炸弹：必须同类型且更大
  if (cur.type !== lastPat.type) return { ok: false, reason: '牌型不同，无法压制' };
  if (cur.length !== lastPat.length) return { ok: false, reason: '张数不同，无法压制' };
  if (cur.mainRank <= lastPat.mainRank) return { ok: false, reason: '不够大' };
  return { ok: true };
}
