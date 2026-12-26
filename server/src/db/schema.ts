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
`;
