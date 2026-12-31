// 《冰冷的她醒来之前》(Embalming Girl) 规则层
// 纯规则定义与判定逻辑，与渲染、网络严格分离。渲染层只读状态，不得改规则。
// 规则来源：用户提供的 13 角色能力表。

// ===== 角色定义 =====
export type RoleId =
  | 'alien'        // 外星人
  | 'infected'     // 感染者
  | 'criminal'     // 犯人
  | 'accomplice'   // 共犯
  | 'president'    // 学生会长
  | 'monitor'      // 班长
  | 'honor'        // 优等生
  | 'discipline'   // 风纪委员
  | 'health'       // 保健委员
  | 'librarian'    // 图书委员
  | 'lady'         // 大小姐
  | 'newspaper'    // 新闻部
  | 'goHome';      // 归宅部

export interface RoleDef {
  id: RoleId;
  name: string;          // 中文名
  nameEn: string;        // 英文名
  mp: number;            // 调和/怀疑的 MP 值
  count: number;         // 全盒中的张数
  faction: Faction;      // 阵营
}

export type Faction = 'alien' | 'infected' | 'criminal' | 'student' | 'goHome';

// 13 种角色（按终局判定优先级排序）
export const ROLES: RoleDef[] = [
  { id: 'alien',      name: '外星人',   nameEn: 'Alien',       mp: -1, count: 1, faction: 'alien' },
  { id: 'infected',   name: '感染者',   nameEn: 'Infected',    mp: 0,  count: 1, faction: 'infected' },
  { id: 'criminal',   name: '犯人',     nameEn: 'Criminal',    mp: 0,  count: 1, faction: 'criminal' },
  { id: 'accomplice', name: '共犯',     nameEn: 'Accomplice',  mp: 0,  count: 1, faction: 'criminal' },
  { id: 'president',  name: '学生会长', nameEn: 'President',   mp: 3,  count: 1, faction: 'student' },
  { id: 'monitor',    name: '班长',     nameEn: 'Monitor',     mp: 2,  count: 2, faction: 'student' },
  { id: 'honor',      name: '优等生',   nameEn: 'Honor',       mp: 2,  count: 2, faction: 'student' },
  { id: 'discipline', name: '风纪委员', nameEn: 'Discipline',  mp: 1,  count: 2, faction: 'student' },
  { id: 'health',     name: '保健委员', nameEn: 'Health',      mp: 1,  count: 2, faction: 'student' },
  { id: 'librarian',  name: '图书委员', nameEn: 'Librarian',   mp: 1,  count: 3, faction: 'student' },
  { id: 'lady',       name: '大小姐',   nameEn: 'Lady',        mp: 1,  count: 3, faction: 'student' },
  { id: 'newspaper',  name: '新闻部',   nameEn: 'Newspaper',   mp: 1,  count: 3, faction: 'student' },
  { id: 'goHome',     name: '归宅部',   nameEn: 'Go-home Club',mp: 0,  count: 3, faction: 'goHome' },
];

// 全盒张数（应为 25）
export const FULL_DECK_COUNT = ROLES.reduce((s, r) => s + r.count, 0);

// ===== 人数配置 =====
export interface PlayerConfig {
  deckSize: number;      // 牌堆张数
  target: number;        // 目标值（调和成功所需 MP 总和）
  removed: RoleId[];     // 移除的具体牌（按 RoleId 列出，含张数）
}

// 移除描述用 (roleId, count) 列表更精确
export interface RemovalSpec { role: RoleId; count: number; }

export function getPlayerConfig(playerCount: number): { deckSize: number; target: number; removals: RemovalSpec[] } {
  switch (playerCount) {
    case 3:
      // 移除共犯(1) + 图书委员(3) + 归宅部(3) = 7 张 → 18 张
      return {
        deckSize: 18,
        target: 9,
        removals: [
          { role: 'accomplice', count: 1 },
          { role: 'librarian', count: 3 },
          { role: 'goHome', count: 3 },
        ],
      };
    case 4:
      // 移除 1 张图书委员 → 24 张
      return {
        deckSize: 24,
        target: 8,
        removals: [{ role: 'librarian', count: 1 }],
      };
    case 5:
      // 全盒 25 张
      return {
        deckSize: 25,
        target: 7,
        removals: [],
      };
    case 6:
      // 移除 1 张图书委员 → 24 张
      return {
        deckSize: 24,
        target: 12,
        removals: [{ role: 'librarian', count: 1 }],
      };
    default:
      throw new Error(`不支持的人数: ${playerCount}`);
  }
}

// 构建牌堆（按人数移除指定牌后返回 RoleId 数组，未洗牌）
export function buildDeck(playerCount: number): RoleId[] {
  const cfg = getPlayerConfig(playerCount);
  // 先生成全盒
  const full: RoleId[] = [];
  for (const r of ROLES) {
    for (let i = 0; i < r.count; i++) full.push(r.id);
  }
  // 移除指定牌
  const deck: RoleId[] = [];
  const removedCount = new Map<RoleId, number>();
  for (const rm of cfg.removals) removedCount.set(rm.role, rm.count);
  for (const card of full) {
    const need = removedCount.get(card) || 0;
    if (need > 0) {
      removedCount.set(card, need - 1); // 移除一张
    } else {
      deck.push(card);
    }
  }
  if (deck.length !== cfg.deckSize) {
    throw new Error(`牌堆张数错误: 期望 ${cfg.deckSize}，实际 ${deck.length}`);
  }
  return deck;
}

// ===== 终局判定（严格按优先级，命中即停） =====
// 输入已计算好的状态，输出 { over, winner }
export interface EndgameInput {
  alienImprisoned: boolean;     // 外星人是否被监禁
  infectedFailed: boolean;      // 感染者是否调和失败
  criminalImprisoned: boolean;  // 犯人是否被监禁
  reconcileSuccess: boolean;    // 调和是否成功（调和值 >= 目标值）
  goHomePresent: boolean;       // 归宅部是否存在
}

export type Winner =
  | 'alien'      // 外星人
  | 'infected'   // 感染者
  | 'criminal'   // 犯人/共犯
  | 'student'    // 学生阵营
  | 'goHome'     // 归宅部
  | 'draw';      // 同归于尽

export function judgeEndgame(input: EndgameInput): { over: boolean; winner: Winner | null } {
  // ① 外星人被监禁 → 外星人胜
  if (input.alienImprisoned) return { over: true, winner: 'alien' };
  // ② 感染者且调和失败 → 感染者胜
  if (input.infectedFailed) return { over: true, winner: 'infected' };
  // ③ 犯人未被监禁 → 犯人胜（共犯同胜）
  if (!input.criminalImprisoned) return { over: true, winner: 'criminal' };
  // ④ 调和成功 → 学生阵营胜
  if (input.reconcileSuccess) return { over: true, winner: 'student' };
  // ⑤ 归宅部渔翁得利
  if (input.goHomePresent) return { over: true, winner: 'goHome' };
  // ⑥ 无人达标 → 同归于尽
  return { over: true, winner: 'draw' };
}

// ===== 怀疑总分计算（负分归 0） =====
export function suspicionScore(mpSum: number): number {
  return Math.max(0, mpSum);
}

// 角色能力描述（供前端展示，纯文本）
export const ROLE_ABILITY: Record<RoleId, string> = {
  alien:      '被监禁即胜。持有期间若有人使用「优等生」能力，可伸舌伪装成犯人。',
  infected:   '调和失败即胜。若此牌在下回合开始时仍正面朝上摆在自己面前，可将调和位置 1 张牌加入手牌。',
  criminal:   '不被监禁即胜。无论正面还是背面，均不能主动打出，只能靠技能转手。',
  accomplice: '犯人胜利即胜。移动 1 张怀疑位置的牌到另一名玩家面前。',
  president:  '调和成功即胜。游戏开始时持此牌者为首个行动的先手玩家（无主动技能）。',
  monitor:    '调和成功即胜。选择 1 名玩家，双方各选 1 张手牌互换。',
  honor:      '调和成功即胜。查看犯人在哪：除你之外所有玩家闭眼，持有犯人牌的玩家伸舌。',
  discipline: '调和成功即胜。查看某人的全部手牌。',
  health:     '调和成功即胜。夺走 1 张已使用的牌（正面打出的非保健委员牌）加入手牌。',
  librarian:  '调和成功即胜。查看调和位置的所有牌（注意保持顺序）。',
  lady:       '调和成功即胜。随机抽 1 名其他玩家 1 张手牌，然后选 1 张自己的手牌返还。',
  newspaper:  '调和成功即胜。所有人将 1 张手牌传给左手玩家（仅剩 1 张者跳过）。',
  goHome:     '无任何人胜利时即胜（渔翁得利）。将 1 张手牌与调和位置 1 张牌交换。',
};

// 角色能否主动打出（正面发动能力）
// 铁律：犯人牌不能主动打出
export function canPlayActively(role: RoleId): boolean {
  return role !== 'criminal';
}

export function getRoleDef(role: RoleId): RoleDef {
  return ROLES.find((r) => r.id === role)!;
}
