// 数据库建表 SQL（内联，编译后不依赖外部 .sql 文件）
// 兼容 SQLite 与 PostgreSQL（datetime('now') 在 PostgreSQL 运行时由 db.ts 转换）

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  nickname      TEXT NOT NULL,
  email         TEXT UNIQUE,
  password_hash TEXT,
  avatar        TEXT DEFAULT '',
  role          TEXT NOT NULL DEFAULT 'user',
  chips         INTEGER NOT NULL DEFAULT 1000,
  diamonds      INTEGER NOT NULL DEFAULT 0,          -- 钻石（管理员发放，1钻石=5000筹码）
  total_games   INTEGER NOT NULL DEFAULT 0,
  total_wins    INTEGER NOT NULL DEFAULT 0,
  total_losses  INTEGER NOT NULL DEFAULT 0,
  total_pushes  INTEGER NOT NULL DEFAULT 0,
  total_bet     INTEGER NOT NULL DEFAULT 0,
  relief_count  INTEGER NOT NULL DEFAULT 0,          -- 被救济次数（筹码为负可向系统申请救济）
  is_guest      INTEGER NOT NULL DEFAULT 0,
  is_banned     INTEGER NOT NULL DEFAULT 0,
  ban_reason    TEXT DEFAULT '',
  last_login    TEXT,
  last_bonus_date TEXT DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS rooms (
  id            TEXT PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  host_id       TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'waiting',
  min_bet       INTEGER NOT NULL DEFAULT 10,
  max_bet       INTEGER NOT NULL DEFAULT 100000,
  max_players   INTEGER NOT NULL DEFAULT 6,
  is_private    INTEGER NOT NULL DEFAULT 0,
  password      TEXT DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS game_rounds (
  id            TEXT PRIMARY KEY,
  room_id       TEXT NOT NULL,
  round_no      INTEGER NOT NULL,
  dealer_hand   TEXT NOT NULL,
  result        TEXT NOT NULL DEFAULT '',
  bets          TEXT NOT NULL DEFAULT '',
  started_at    TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at      TEXT
);

CREATE TABLE IF NOT EXISTS hand_history (
  id            TEXT PRIMARY KEY,
  round_id      TEXT NOT NULL,
  user_id       TEXT NOT NULL,
  room_id       TEXT NOT NULL,
  bet           INTEGER NOT NULL,
  payout        INTEGER NOT NULL,
  hand_json     TEXT NOT NULL DEFAULT '',
  dealer_json   TEXT NOT NULL DEFAULT '',
  result        TEXT NOT NULL,
  is_insurance  INTEGER NOT NULL DEFAULT 0,
  insurance_payout INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS leaderboard (
  user_id       TEXT PRIMARY KEY,
  nickname      TEXT NOT NULL,
  avatar        TEXT DEFAULT '',
  chips         INTEGER NOT NULL DEFAULT 0,
  wins          INTEGER NOT NULL DEFAULT 0,
  games         INTEGER NOT NULL DEFAULT 0,
  win_rate      REAL NOT NULL DEFAULT 0,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS achievements (
  id            TEXT PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  description   TEXT NOT NULL,
  icon          TEXT DEFAULT '',
  condition_type TEXT NOT NULL,
  condition_value INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_achievements (
  user_id       TEXT NOT NULL,
  achievement_code TEXT NOT NULL,
  unlocked_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, achievement_code)
);

CREATE TABLE IF NOT EXISTS daily_tasks (
  id            TEXT PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  description   TEXT NOT NULL,
  reward        INTEGER NOT NULL,
  condition_type TEXT NOT NULL,
  condition_value INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_daily_tasks (
  user_id       TEXT NOT NULL,
  task_code     TEXT NOT NULL,
  progress      INTEGER NOT NULL DEFAULT 0,
  claimed       INTEGER NOT NULL DEFAULT 0,
  task_date     TEXT NOT NULL,
  PRIMARY KEY (user_id, task_code, task_date)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id            TEXT PRIMARY KEY,
  room_id       TEXT NOT NULL,
  user_id       TEXT NOT NULL,
  nickname      TEXT NOT NULL,
  avatar        TEXT DEFAULT '',
  content       TEXT NOT NULL,
  type          TEXT NOT NULL DEFAULT 'text',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS friendships (
  user_id       TEXT NOT NULL,
  friend_id     TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'accepted',
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, friend_id)
);

CREATE TABLE IF NOT EXISTS reports (
  id            TEXT PRIMARY KEY,
  reporter_id   TEXT NOT NULL,
  target_id     TEXT NOT NULL,
  room_id       TEXT DEFAULT '',
  reason        TEXT NOT NULL,
  detail        TEXT DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'pending',
  handled_by    TEXT DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS announcements (
  id            TEXT PRIMARY KEY,
  title         TEXT NOT NULL,
  content       TEXT NOT NULL,
  type          TEXT NOT NULL DEFAULT 'system',
  is_active     INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id            TEXT PRIMARY KEY,
  user_id       TEXT DEFAULT '',
  action        TEXT NOT NULL,
  target_type   TEXT DEFAULT '',
  target_id     TEXT DEFAULT '',
  detail        TEXT DEFAULT '',
  ip            TEXT DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===== 共创画板 =====

-- 画板笔迹：每一条连续笔迹一笔记录
CREATE TABLE IF NOT EXISTS canvas_strokes (
  id            TEXT PRIMARY KEY,
  author_id     TEXT NOT NULL,
  layer_id      TEXT NOT NULL DEFAULT 'default',
  brush_type    TEXT NOT NULL DEFAULT 'pen',        -- pen(硬边) | soft(软边) | spray(喷枪)
  color         TEXT NOT NULL DEFAULT '#000000',
  width         REAL NOT NULL DEFAULT 4,
  opacity       REAL NOT NULL DEFAULT 1,
  points        TEXT NOT NULL DEFAULT '[]',          -- JSON: [{x,y,pressure},...]
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 画板文字
CREATE TABLE IF NOT EXISTS canvas_texts (
  id            TEXT PRIMARY KEY,
  author_id     TEXT NOT NULL,
  layer_id      TEXT NOT NULL DEFAULT 'default',
  x             REAL NOT NULL DEFAULT 0,
  y             REAL NOT NULL DEFAULT 0,
  content       TEXT NOT NULL DEFAULT '',
  font          TEXT NOT NULL DEFAULT '32px sans-serif',
  color         TEXT NOT NULL DEFAULT '#000000',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 画板贴图（消耗 500 筹码/次）
CREATE TABLE IF NOT EXISTS canvas_stickers (
  id            TEXT PRIMARY KEY,
  author_id     TEXT NOT NULL,
  layer_id      TEXT NOT NULL DEFAULT 'default',
  image_url     TEXT NOT NULL DEFAULT '',
  x             REAL NOT NULL DEFAULT 0,
  y             REAL NOT NULL DEFAULT 0,
  scale         REAL NOT NULL DEFAULT 1,
  rotation      REAL NOT NULL DEFAULT 0,
  cost          INTEGER NOT NULL DEFAULT 500,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 画板图层
CREATE TABLE IF NOT EXISTS canvas_layers (
  id            TEXT PRIMARY KEY,
  author_id     TEXT NOT NULL,
  name          TEXT NOT NULL DEFAULT '图层',
  sort_order    INTEGER NOT NULL DEFAULT 0,
  visible       INTEGER NOT NULL DEFAULT 1,
  locked        INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 画板禁画状态（管理员封禁/解封）
CREATE TABLE IF NOT EXISTS canvas_ban (
  user_id       TEXT PRIMARY KEY,
  banned        INTEGER NOT NULL DEFAULT 0,
  by_admin      TEXT DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 筹码流水（贴图扣费/充值/救济等）
CREATE TABLE IF NOT EXISTS chip_ledger (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL,
  change        INTEGER NOT NULL,                    -- 正为入账，负为出账
  reason        TEXT NOT NULL DEFAULT '',            -- sticker | recharge | relief | admin_adjust | redpack_* | diamond_exchange
  target_id     TEXT DEFAULT '',
  balance_after INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===== 聊天房 =====

-- 聊天房消息（含图片/表情，图片存本地文件路径）
CREATE TABLE IF NOT EXISTS chat_room_messages (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL,
  nickname      TEXT NOT NULL,
  avatar        TEXT DEFAULT '',
  type          TEXT NOT NULL DEFAULT 'text',        -- text | image | emoji | system
  content       TEXT NOT NULL DEFAULT '',
  image_path    TEXT DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 禁言状态（until 为 0 表示永久禁言；否则为到期毫秒时间戳）
CREATE TABLE IF NOT EXISTS chat_mutes (
  user_id       TEXT PRIMARY KEY,
  until         INTEGER NOT NULL DEFAULT 0,          -- 0 = 永久
  reason        TEXT DEFAULT '',
  by_admin      TEXT DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 置顶信息（单条，可替换）
CREATE TABLE IF NOT EXISTS chat_pins (
  id            TEXT PRIMARY KEY,
  msg_id        TEXT DEFAULT '',
  content       TEXT NOT NULL DEFAULT '',
  by_admin      TEXT DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 红包
CREATE TABLE IF NOT EXISTS chat_redpacks (
  id            TEXT PRIMARY KEY,
  sender_id     TEXT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'equal',       -- equal | lucky
  asset         TEXT NOT NULL DEFAULT 'chips',       -- chips | diamonds
  total         INTEGER NOT NULL,
  count         INTEGER NOT NULL,
  remaining     INTEGER NOT NULL,                    -- 剩余金额
  remaining_count INTEGER NOT NULL,                  -- 剩余可领个数
  status        TEXT NOT NULL DEFAULT 'active',      -- active | finished | expired
  expired_at    TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 红包领取明细（UNIQUE(pack_id,user_id) 防重复领）
CREATE TABLE IF NOT EXISTS chat_redpack_grabs (
  id            TEXT PRIMARY KEY,
  pack_id       TEXT NOT NULL,
  user_id       TEXT NOT NULL,
  amount        INTEGER NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(pack_id, user_id)
);

-- 钻石流水
CREATE TABLE IF NOT EXISTS diamond_ledger (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL,
  change        INTEGER NOT NULL,                    -- 正为入账，负为出账
  reason        TEXT NOT NULL DEFAULT '',            -- admin_grant | exchange | redpack_*
  target_id     TEXT DEFAULT '',
  balance_after INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===== 表情包 =====

-- 表情包定义（9 个付费表情包，emoji 列表存 JSON）
CREATE TABLE IF NOT EXISTS emoji_packs (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  emojis        TEXT NOT NULL DEFAULT '[]',          -- JSON 字符串数组
  price         INTEGER NOT NULL DEFAULT 5000,       -- 筹码价格
  sort_order    INTEGER NOT NULL DEFAULT 0
);

-- 用户已购表情包
CREATE TABLE IF NOT EXISTS user_emoji_packs (
  user_id       TEXT NOT NULL,
  pack_id       TEXT NOT NULL,
  purchased_at  TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, pack_id)
);

-- ===== 棋类对战 =====

-- 棋谱（每步走子记录，支持回放）
CREATE TABLE IF NOT EXISTS board_game_moves (
  id            TEXT PRIMARY KEY,
  room_id       TEXT NOT NULL,
  round_no      INTEGER NOT NULL DEFAULT 1,
  player_id     TEXT DEFAULT '',
  side          TEXT NOT NULL,                        -- red/black
  from_row      INTEGER NOT NULL,
  from_col      INTEGER NOT NULL,
  to_row        INTEGER NOT NULL,
  to_col        INTEGER NOT NULL,
  captured      TEXT DEFAULT '',
  move_time     TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 对局记录（每局结果，含下注结算）
CREATE TABLE IF NOT EXISTS board_game_records (
  id            TEXT PRIMARY KEY,
  room_id       TEXT NOT NULL,
  game_type     TEXT NOT NULL,
  red_id        TEXT DEFAULT '',
  black_id      TEXT DEFAULT '',
  winner        TEXT DEFAULT '',
  result        TEXT DEFAULT '',                      -- red_win/black_win/draw/...
  bet           INTEGER NOT NULL DEFAULT 0,
  started_at    TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at      TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===== 社区公告 =====

-- 社区公告（两行：system_update 系统更新 + admin_notice 管理员公告）
CREATE TABLE IF NOT EXISTS community_announcements (
  id            TEXT PRIMARY KEY,                     -- 'system_update' | 'admin_notice'
  content       TEXT NOT NULL DEFAULT '',
  updated_by    TEXT DEFAULT '',
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 系统更新日志（每次更新追加一条，累积展示）
CREATE TABLE IF NOT EXISTS system_updates (
  id            TEXT PRIMARY KEY,
  content       TEXT NOT NULL DEFAULT '',
  updated_by    TEXT DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===== Bug 留言箱 =====

-- Bug 留言（玩家提交；附件最多 3 张，存 JSON 数组路径）
CREATE TABLE IF NOT EXISTS bug_reports (
  id            TEXT PRIMARY KEY,
  title         TEXT NOT NULL,
  description   TEXT NOT NULL,
  repro_steps   TEXT DEFAULT '',
  attachments   TEXT DEFAULT '[]',                 -- JSON: ["/uploads/xxx.png", ...]
  author_id     TEXT NOT NULL,
  author_nickname TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending',   -- pending | processing | fixed | rejected | rewarded
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Bug 批注 + 状态变更日志（历史只增不删）
CREATE TABLE IF NOT EXISTS bug_comments (
  id            TEXT PRIMARY KEY,
  bug_id        TEXT NOT NULL,
  admin_id      TEXT NOT NULL,
  admin_nickname TEXT NOT NULL,
  content       TEXT DEFAULT '',
  status_from   TEXT DEFAULT '',
  status_to     TEXT DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Bug 奖励记录（含幂等键，防重复发奖）
CREATE TABLE IF NOT EXISTS bug_rewards (
  id            TEXT PRIMARY KEY,
  bug_id        TEXT NOT NULL,
  recipient_id  TEXT NOT NULL,
  admin_id      TEXT NOT NULL,
  admin_nickname TEXT NOT NULL,
  asset         TEXT NOT NULL,                     -- chips | diamonds
  amount        INTEGER NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,            -- 幂等键：bug_id + asset + 序号
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===== 房间邀请 =====

-- 邀请记录（状态机：pending→accepted/rejected/timeout/blocked/auto_rejected）
CREATE TABLE IF NOT EXISTS room_invites (
  id            TEXT PRIMARY KEY,
  inviter_id    TEXT NOT NULL,
  invitee_id    TEXT NOT NULL,
  room_id       TEXT NOT NULL,
  room_name     TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'pending',
  expires_at    INTEGER NOT NULL,                     -- 过期时间戳（毫秒）
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 用户邀请设置（自动拒绝开关）
CREATE TABLE IF NOT EXISTS user_invite_settings (
  user_id       TEXT PRIMARY KEY,
  auto_reject   INTEGER NOT NULL DEFAULT 0            -- 1=自动拒绝所有邀请
);

-- 邀请日志（审计：邀请者/被邀请者/房间/时间/结果）
CREATE TABLE IF NOT EXISTS invite_logs (
  id            TEXT PRIMARY KEY,
  inviter_id    TEXT NOT NULL,
  invitee_id    TEXT NOT NULL,
  room_id       TEXT NOT NULL,
  result        TEXT NOT NULL DEFAULT '',             -- sent/accepted/rejected/timeout/blocked/auto_rejected
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===== 学习空间 =====

-- 学科（可配置扩展）
CREATE TABLE IF NOT EXISTS ls_subjects (
  id            TEXT PRIMARY KEY,                     -- 'business' | 'chinese' | ...
  name          TEXT NOT NULL,                        -- 商管 / 语文 / ...
  sort_order    INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'developing',   -- active | developing
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 程序登记（商管测试网站这类 HTML 程序）
CREATE TABLE IF NOT EXISTS ls_programs (
  id            TEXT PRIMARY KEY,
  subject_id    TEXT NOT NULL,
  name          TEXT NOT NULL,
  entry_path    TEXT NOT NULL DEFAULT '',             -- 入口相对路径
  category      TEXT NOT NULL DEFAULT '2-测试网站',    -- 1-知识总结 | 2-测试网站 | 3-讲解教学
  importer_id   TEXT DEFAULT '',
  importer_nickname TEXT DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'enabled',      -- enabled | disabled
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 资料清单（PDF 等，manifest 镜像）
CREATE TABLE IF NOT EXISTS ls_materials (
  id            TEXT PRIMARY KEY,
  subject_id    TEXT NOT NULL,
  name          TEXT NOT NULL,
  path          TEXT NOT NULL DEFAULT '',             -- 相对 data/learning-space 的路径
  size          INTEGER NOT NULL DEFAULT 0,
  type          TEXT NOT NULL DEFAULT '',             -- pdf | docx | ...
  category      TEXT NOT NULL DEFAULT '3-讲解教学',
  importer_id   TEXT DEFAULT '',
  importer_nickname TEXT DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'enabled',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 做题进度（登录用户）
CREATE TABLE IF NOT EXISTS ls_progress (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL,
  subject_id    TEXT NOT NULL,
  quiz_id       TEXT NOT NULL,
  completed     INTEGER NOT NULL DEFAULT 0,
  total         INTEGER NOT NULL DEFAULT 0,
  correct       INTEGER NOT NULL DEFAULT 0,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, quiz_id)
);

-- 错题本（登录用户）
CREATE TABLE IF NOT EXISTS ls_wrong (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL,
  subject_id    TEXT NOT NULL,
  question_id   TEXT NOT NULL,
  chosen        INTEGER DEFAULT -1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, question_id)
);

-- ===== 物理学习程序（physics-learn）持久化 =====
-- 物理网站有独立的账号体系（注册/游客可选），用 uid 作为数据归属键：
--   - 游客：uid 为匿名设备 ID（前端生成，可换设备用同步码迁移）
--   - 注册用户：uid 为物理程序内账号 ID
-- 独立于 21 点游戏主站的 users 表，绝不读写主站筹码/聊天/房间/画板库。

-- 物理程序用户（昵称 + 可选密码，游客无密码）
CREATE TABLE IF NOT EXISTS physics_users (
  id            TEXT PRIMARY KEY,                     -- 注册账号ID 或 匿名设备ID
  nickname      TEXT NOT NULL DEFAULT '',
  password_hash TEXT DEFAULT '',                      -- 空 = 游客（无密码）
  is_guest      INTEGER NOT NULL DEFAULT 0,           -- 1 = 游客
  sync_code     TEXT DEFAULT '',                      -- 同步码（换设备迁移用，可置空）
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 物理学习进度（按章节）
CREATE TABLE IF NOT EXISTS physics_progress (
  id            TEXT PRIMARY KEY,
  uid           TEXT NOT NULL,
  chapter       TEXT NOT NULL,                        -- A.1 / B.3 ...
  completed     INTEGER NOT NULL DEFAULT 0,
  total         INTEGER NOT NULL DEFAULT 0,
  correct       INTEGER NOT NULL DEFAULT 0,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(uid, chapter)
);

-- 物理错题本
CREATE TABLE IF NOT EXISTS physics_wrong (
  id            TEXT PRIMARY KEY,
  uid           TEXT NOT NULL,
  question_id   TEXT NOT NULL,
  chapter       TEXT NOT NULL DEFAULT '',
  count         INTEGER NOT NULL DEFAULT 1,
  manual        INTEGER NOT NULL DEFAULT 0,           -- 1 = 手动标注
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(uid, question_id)
);

-- 物理答题记录（可选，用于统计）
CREATE TABLE IF NOT EXISTS physics_answers (
  id            TEXT PRIMARY KEY,
  uid           TEXT NOT NULL,
  question_id   TEXT NOT NULL,
  chapter       TEXT NOT NULL DEFAULT '',
  correct       INTEGER NOT NULL DEFAULT 0,
  answer        TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 物理主观题草稿（按题隔离，含「撤」快照）
CREATE TABLE IF NOT EXISTS physics_drafts (
  id            TEXT PRIMARY KEY,
  uid           TEXT NOT NULL,
  question_id   TEXT NOT NULL,
  content       TEXT NOT NULL DEFAULT '',             -- 当前草稿
  snapshot      TEXT NOT NULL DEFAULT '',             -- 上次提交前快照（用于「撤」）
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(uid, question_id)
);

-- 物理智能体会话（按题隔离）
CREATE TABLE IF NOT EXISTS physics_agent_sessions (
  id            TEXT PRIMARY KEY,
  uid           TEXT NOT NULL,
  question_id   TEXT NOT NULL DEFAULT '',             -- 空 = 全局会话
  messages      TEXT NOT NULL DEFAULT '[]',           -- JSON 数组 [{role,content,ts}]
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(uid, question_id)
);

-- 物理用户偏好（中英偏好 / 方法课进度 / 其他 KV）
CREATE TABLE IF NOT EXISTS physics_prefs (
  id            TEXT PRIMARY KEY,
  uid           TEXT NOT NULL,
  prefs         TEXT NOT NULL DEFAULT '{}',           -- JSON 对象 {lang, methodProgress,...}
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(uid)
);
`;
