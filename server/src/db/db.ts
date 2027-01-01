import { DatabaseSync } from 'node:sqlite';
import { config } from '../config/index.js';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { SCHEMA_SQL } from './schema.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// 统一的轻量数据库访问接口。支持 SQLite（node:sqlite 内置，无需原生编译）与 PostgreSQL（pg）。
// 为简化参数占位符差异，内部统一使用 ? 占位符（PostgreSQL 运行时转换为 $1/$2...）。

let sqlite: DatabaseSync | null = null;
let pgPool: any = null;

function ensureDir(p: string) {
  const dir = path.dirname(p);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function initSqlite() {
  const dbPath = path.resolve(__dirname, '../../..', config.sqlitePath);
  ensureDir(dbPath);
  sqlite = new DatabaseSync(dbPath);
  sqlite.exec('PRAGMA journal_mode = WAL;');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  return sqlite;
}

async function initPg() {
  const { Pool } = await import('pg');
  pgPool = new Pool({ connectionString: config.databaseUrl });
  return pgPool;
}

export async function initDb() {
  if (config.dbType === 'postgres') {
    await initPg();
  } else {
    initSqlite();
  }
  await runMigrations();
}

// 将 ? 占位符转换为 PostgreSQL 的 $n，并转换 SQLite 专有语法
function pgQuery(sql: string) {
  let i = 0;
  let converted = sql.replace(/\?/g, () => `$${++i}`);
  // SQLite datetime('now') → PostgreSQL CURRENT_TIMESTAMP
  converted = converted.replace(/datetime\('now'\)/g, 'CURRENT_TIMESTAMP');
  // SQLite upsert 关键字 excluded → PostgreSQL EXCLUDED（大小写敏感）
  converted = converted.replace(/\bexcluded\./g, 'EXCLUDED.');
  return converted;
}

// node:sqlite 不支持绑定参数，通过匿名/命名参数。这里统一做参数绑定。
function sqliteRun(query: string, params: any[]): any {
  // node:sqlite 的 StatementSync.run 支持匿名参数
  const stmt = sqlite!.prepare(query);
  return stmt.run(...params);
}

function sqliteGet(query: string, params: any[]): any {
  const stmt = sqlite!.prepare(query);
  return stmt.get(...params);
}

function sqliteAll(query: string, params: any[]): any[] {
  const stmt = sqlite!.prepare(query);
  return stmt.all(...params);
}

export async function run(query: string, params: any[] = []): Promise<any> {
  if (pgPool) {
    const res = await pgPool.query(pgQuery(query), params);
    return res;
  }
  return sqliteRun(query, params);
}

export async function get<T = any>(query: string, params: any[] = []): Promise<T | undefined> {
  if (pgPool) {
    const res = await pgPool.query(pgQuery(query), params);
    return res.rows[0] as T;
  }
  return sqliteGet(query, params) as T;
}

export async function all<T = any>(query: string, params: any[] = []): Promise<T[]> {
  if (pgPool) {
    const res = await pgPool.query(pgQuery(query), params);
    return res.rows as T[];
  }
  return sqliteAll(query, params) as T[];
}

export async function exec(sql: string): Promise<void> {
  if (pgPool) {
    await pgPool.query(sql);
  } else {
    sqlite!.exec(sql);
  }
}

// 事务执行：在同一个事务里跑 callback（回调内用 run/get/all），失败自动回滚
// 仅 SQLite 支持真正原子事务；PostgreSQL 下退化为顺序执行（由 RPC 或外键兜底）
export async function transaction<T>(fn: () => Promise<T>): Promise<T> {
  if (pgPool) {
    // PostgreSQL：用客户端连接池做单连接事务
    const client = await pgPool.connect();
    try {
      await client.query('BEGIN');
      const result = await runWithClient(client, fn);
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }
  sqlite!.exec('BEGIN');
  try {
    const result = await fn();
    sqlite!.exec('COMMIT');
    return result;
  } catch (e) {
    sqlite!.exec('ROLLBACK');
    throw e;
  }
}

// 事务内用同一个连接执行回调（PostgreSQL 分支需要）
async function runWithClient<T>(client: any, fn: () => Promise<T>): Promise<T> {
  // 临时把 pgPool 替换成单连接，让 run/get/all 走同一事务连接
  const saved = pgPool;
  const singleConn = {
    query: (sql: string, params?: any[]) => client.query(pgQuery(sql), params),
  };
  pgPool = singleConn as any;
  try {
    return await fn();
  } finally {
    pgPool = saved;
  }
}

// 运行迁移：将建表 SQL 逐条执行
export async function runMigrations() {
  let schema = SCHEMA_SQL;
  // PostgreSQL：转换 SQLite 专有语法
  if (pgPool) {
    schema = schema.replace(/datetime\('now'\)/g, 'CURRENT_TIMESTAMP');
  }
  // 去掉注释
  const cleaned = schema.replace(/--[^\n]*/g, '');
  const statements = cleaned
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  for (const stmt of statements) {
    await exec(stmt);
  }
  await migrateColumns();
  await migrateSystemUpdates();
  await seedStaticData();
}

// 迁移旧版 system_update 单条公告到新的 system_updates 更新日志表（只搬一次）
async function migrateSystemUpdates() {
  try {
    // 若 system_updates 表为空，且有旧版 system_update 内容，则搬过去
    const count = await get<any>('SELECT COUNT(*) as c FROM system_updates');
    if (count.c > 0) return;
    const old = await get<any>("SELECT content, updated_by, updated_at FROM community_announcements WHERE id = 'system_update'");
    if (old && old.content && old.content.trim() && old.content !== '欢迎来到狼王的服务器！') {
      await run('INSERT INTO system_updates (id, content, updated_by) VALUES (?,?,?)',
        [newId('su_'), old.content, old.updated_by || '']);
    }
  } catch (e) {
    console.warn('[migrate] migrateSystemUpdates 失败:', (e as any)?.message);
  }
}

// 增量迁移：为已存在的表补齐后加的字段（CREATE TABLE IF NOT EXISTS 不会更新旧表）
async function migrateColumns() {
  // users.relief_count：被救济次数
  await addColumnIfMissing('users', 'relief_count', 'INTEGER NOT NULL DEFAULT 0');
  // users.diamonds：钻石（管理员发放，1钻石=5000筹码）
  await addColumnIfMissing('users', 'diamonds', 'INTEGER NOT NULL DEFAULT 0');
  // ls_programs.version：程序版本号
  await addColumnIfMissing('ls_programs', 'version', "TEXT NOT NULL DEFAULT '1.0.0'");
}

async function addColumnIfMissing(table: string, column: string, definition: string) {
  try {
    let exists = false;
    if (pgPool) {
      // PostgreSQL：查 information_schema 判断列是否存在
      const rows = await all<any>(
        `SELECT column_name FROM information_schema.columns WHERE table_name = $1 AND column_name = $2`,
        [table, column]
      );
      exists = rows.length > 0;
    } else {
      const cols = await all<any>(`PRAGMA table_info(${table})`);
      exists = cols.some((c) => c.name === column);
    }
    if (!exists) {
      await exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  } catch (e) {
    // 列已存在或其它异常时忽略（避免启动失败）
    console.warn(`[migrate] addColumnIfMissing ${table}.${column} 失败:`, (e as any)?.message);
  }
}

// 种子数据：成就、每日任务
async function seedStaticData() {
  const achievements = [
    { code: 'first_win', name: '初战告捷', description: '赢得第一局', icon: '🏆', condition_type: 'wins', condition_value: 1 },
    { code: 'ten_wins', name: '十连胜将', description: '累计赢得 10 局', icon: '🥇', condition_type: 'wins', condition_value: 10 },
    { code: 'hundred_wins', name: '百胜之王', description: '累计赢得 100 局', icon: '👑', condition_type: 'wins', condition_value: 100 },
    { code: 'blackjack', name: '天胡', description: '拿到一次 Blackjack', icon: '🃏', condition_type: 'blackjack', condition_value: 1 },
    { code: 'games_50', name: '老玩家', description: '累计玩 50 局', icon: '🎲', condition_type: 'games', condition_value: 50 },
    { code: 'rich', name: '腰缠万贯', description: '筹码达到 100000', icon: '💰', condition_type: 'chips', condition_value: 100000 },
  ];
  for (const a of achievements) {
    const exist = await get('SELECT id FROM achievements WHERE code = ?', [a.code]);
    if (!exist) {
      await run(
        'INSERT INTO achievements (id, code, name, description, icon, condition_type, condition_value) VALUES (?,?,?,?,?,?,?)',
        [newId(), a.code, a.name, a.description, a.icon, a.condition_type, a.condition_value]
      );
    }
  }

  const tasks = [
    { code: 'play_3', name: '每日三局', description: '今日完成 3 局游戏', reward: 100, condition_type: 'games', condition_value: 3 },
    { code: 'win_1', name: '每日一胜', description: '今日赢得 1 局', reward: 200, condition_type: 'wins', condition_value: 1 },
    { code: 'bj_1', name: '天胡达人', description: '今日拿到 1 次 Blackjack', reward: 300, condition_type: 'blackjack', condition_value: 1 },
  ];
  for (const t of tasks) {
    const exist = await get('SELECT id FROM daily_tasks WHERE code = ?', [t.code]);
    if (!exist) {
      await run(
        'INSERT INTO daily_tasks (id, code, name, description, reward, condition_type, condition_value) VALUES (?,?,?,?,?,?,?)',
        [newId(), t.code, t.name, t.description, t.reward, t.condition_type, t.condition_value]
      );
    }
  }
}

import { nanoid } from 'nanoid';

export function newId(prefix = ''): string {
  return prefix + nanoid(16);
}

export function genRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}
