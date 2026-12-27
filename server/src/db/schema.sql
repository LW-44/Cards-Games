-- 21 点多人联机数据库建表 SQL
-- 兼容 SQLite 与 PostgreSQL（通过 db.ts 抽象层执行）

-- 用户表
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  nickname      TEXT NOT NULL,
  email         TEXT UNIQUE,
  password_hash TEXT,
  avatar        TEXT DEFAULT '',
  role          TEXT NOT NULL DEFAULT 'user',        -- user | admin
  chips         INTEGER NOT NULL DEFAULT 1000,
  diamonds      INTEGER NOT NULL DEFAULT 0,          -- 钻石（管理员发放，1钻石=5000筹码）
  total_games   INTEGER NOT NULL DEFAULT 0,
  total_wins    INTEGER NOT NULL DEFAULT 0,
  total_losses  INTEGER NOT NULL DEFAULT 0,
  total_pushes  INTEGER NOT NULL DEFAULT 0,
  total_bet     INTEGER NOT NULL DEFAULT 0,
  relief_count  INTEGER NOT NULL DEFAULT 0,          -- 被救济次数
  is_guest      INTEGER NOT NULL DEFAULT 0,          -- 1 = 游客
  is_banned     INTEGER NOT NULL DEFAULT 0,
  ban_reason    TEXT DEFAULT '',
  last_login    TEXT,
  last_bonus_date TEXT DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 房间表
CREATE TABLE IF NOT EXISTS rooms (
  id            TEXT PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,                -- 6 位房间码
  name          TEXT NOT NULL,
  host_id       TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'waiting',     -- waiting | playing | finished
  min_bet       INTEGER NOT NULL DEFAULT 10,
  max_bet       INTEGER NOT NULL DEFAULT 100000,
  max_players   INTEGER NOT NULL DEFAULT 6,
  is_private    INTEGER NOT NULL DEFAULT 0,
  password      TEXT DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 牌局表（一局从下注到结算）
CREATE TABLE IF NOT EXISTS game_rounds (
  id            TEXT PRIMARY KEY,
  room_id       TEXT NOT NULL,
  round_no      INTEGER NOT NULL,
  dealer_hand   TEXT NOT NULL,                       -- JSON 字符串
  result        TEXT NOT NULL DEFAULT '',            -- JSON: 各玩家结果
  bets          TEXT NOT NULL DEFAULT '',            -- JSON: 各玩家下注
  started_at    TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at      TEXT
);

-- 玩家历史记录（每个玩家每局的个人结果）
CREATE TABLE IF NOT EXISTS hand_history (
  id            TEXT PRIMARY KEY,
  round_id      TEXT NOT NULL,
  user_id       TEXT NOT NULL,
  room_id       TEXT NOT NULL,
  bet           INTEGER NOT NULL,
  payout        INTEGER NOT NULL,                    -- 净盈亏（含返还本金）
  hand_json     TEXT NOT NULL DEFAULT '',            -- 玩家手牌与行动 JSON
  dealer_json   TEXT NOT NULL DEFAULT '',
  result        TEXT NOT NULL,                       -- win | lose | push | blackjack | surrender | bust
  is_insurance  INTEGER NOT NULL DEFAULT 0,
  insurance_payout INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 排行榜快照（可实时重算，此处作为缓存表）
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

-- 成就表
CREATE TABLE IF NOT EXISTS achievements (
  id            TEXT PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,                -- first_win | ten_wins | ...
  name          TEXT NOT NULL,
  description   TEXT NOT NULL,
  icon          TEXT DEFAULT '',
  condition_type TEXT NOT NULL,                      -- wins | games | chips | blackjack
  condition_value INTEGER NOT NULL
);

-- 用户成就表
CREATE TABLE IF NOT EXISTS user_achievements (
  user_id       TEXT NOT NULL,
  achievement_code TEXT NOT NULL,
  unlocked_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, achievement_code)
);

-- 每日任务表
CREATE TABLE IF NOT EXISTS daily_tasks (
  id            TEXT PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  description   TEXT NOT NULL,
  reward        INTEGER NOT NULL,
  condition_type TEXT NOT NULL,
  condition_value INTEGER NOT NULL
);

-- 用户每日任务进度
CREATE TABLE IF NOT EXISTS user_daily_tasks (
  user_id       TEXT NOT NULL,
  task_code     TEXT NOT NULL,
  progress      INTEGER NOT NULL DEFAULT 0,
  claimed       INTEGER NOT NULL DEFAULT 0,
  task_date     TEXT NOT NULL,
  PRIMARY KEY (user_id, task_code, task_date)
);

-- 聊天消息（房间内）
CREATE TABLE IF NOT EXISTS chat_messages (
  id            TEXT PRIMARY KEY,
  room_id       TEXT NOT NULL,
  user_id       TEXT NOT NULL,
  nickname      TEXT NOT NULL,
  avatar        TEXT DEFAULT '',
  content       TEXT NOT NULL,
  type          TEXT NOT NULL DEFAULT 'text',        -- text | emoji | system
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 好友关系
CREATE TABLE IF NOT EXISTS friendships (
  user_id       TEXT NOT NULL,
  friend_id     TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'accepted',    -- pending | accepted | blocked
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, friend_id)
);

-- 举报表
CREATE TABLE IF NOT EXISTS reports (
  id            TEXT PRIMARY KEY,
  reporter_id   TEXT NOT NULL,
  target_id     TEXT NOT NULL,
  room_id       TEXT DEFAULT '',
  reason        TEXT NOT NULL,
  detail        TEXT DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'pending',     -- pending | resolved | dismissed
  handled_by    TEXT DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 公告表
CREATE TABLE IF NOT EXISTS announcements (
  id            TEXT PRIMARY KEY,
  title         TEXT NOT NULL,
  content       TEXT NOT NULL,
  type          TEXT NOT NULL DEFAULT 'system',      -- system | notice | maintenance
  is_active     INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 审计日志表
CREATE TABLE IF NOT EXISTS audit_logs (
  id            TEXT PRIMARY KEY,
  user_id       TEXT DEFAULT '',
  action        TEXT NOT NULL,                       -- login | bet | settle | admin_*
  target_type   TEXT DEFAULT '',
  target_id     TEXT DEFAULT '',
  detail        TEXT DEFAULT '',
  ip            TEXT DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===== 共创画板 =====

-- 画板笔迹
CREATE TABLE IF NOT EXISTS canvas_strokes (
  id            TEXT PRIMARY KEY,
  author_id     TEXT NOT NULL,
  layer_id      TEXT NOT NULL DEFAULT 'default',
  brush_type    TEXT NOT NULL DEFAULT 'pen',
  color         TEXT NOT NULL DEFAULT '#000000',
  width         REAL NOT NULL DEFAULT 4,
  opacity       REAL NOT NULL DEFAULT 1,
  points        TEXT NOT NULL DEFAULT '[]',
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

-- 画板贴图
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

-- 画板禁画状态
CREATE TABLE IF NOT EXISTS canvas_ban (
  user_id       TEXT PRIMARY KEY,
  banned        INTEGER NOT NULL DEFAULT 0,
  by_admin      TEXT DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 筹码流水
CREATE TABLE IF NOT EXISTS chip_ledger (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL,
  change        INTEGER NOT NULL,
  reason        TEXT NOT NULL DEFAULT '',
  target_id     TEXT DEFAULT '',
  balance_after INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ===== 聊天房 =====

CREATE TABLE IF NOT EXISTS chat_room_messages (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL,
  nickname      TEXT NOT NULL,
  avatar        TEXT DEFAULT '',
  type          TEXT NOT NULL DEFAULT 'text',
  content       TEXT NOT NULL DEFAULT '',
  image_path    TEXT DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS chat_mutes (
  user_id       TEXT PRIMARY KEY,
  until         INTEGER NOT NULL DEFAULT 0,
  reason        TEXT DEFAULT '',
  by_admin      TEXT DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS chat_pins (
  id            TEXT PRIMARY KEY,
  msg_id        TEXT DEFAULT '',
  content       TEXT NOT NULL DEFAULT '',
  by_admin      TEXT DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS chat_redpacks (
  id            TEXT PRIMARY KEY,
  sender_id     TEXT NOT NULL,
  kind          TEXT NOT NULL DEFAULT 'equal',
  asset         TEXT NOT NULL DEFAULT 'chips',
  total         INTEGER NOT NULL,
  count         INTEGER NOT NULL,
  remaining     INTEGER NOT NULL,
  remaining_count INTEGER NOT NULL,
  status        TEXT NOT NULL DEFAULT 'active',
  expired_at    TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS chat_redpack_grabs (
  id            TEXT PRIMARY KEY,
  pack_id       TEXT NOT NULL,
  user_id       TEXT NOT NULL,
  amount        INTEGER NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(pack_id, user_id)
);

CREATE TABLE IF NOT EXISTS diamond_ledger (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL,
  change        INTEGER NOT NULL,
  reason        TEXT NOT NULL DEFAULT '',
  target_id     TEXT DEFAULT '',
  balance_after INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
