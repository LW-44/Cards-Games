#!/usr/bin/env bash
# 21 点游戏数据库自动备份脚本（Linux / macOS）
# 用法：./scripts/backup.sh [保留份数，默认 14]

set -euo pipefail

KEEP=${1:-14}
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB="$ROOT/data/blackjack.db"
BACKUP_DIR="$ROOT/backup"
STAMP="$(date +%Y%m%d_%H%M%S)"

mkdir -p "$BACKUP_DIR"

if [ ! -f "$DB" ]; then
  echo "[跳过] 未找到数据库文件 $DB"
  exit 0
fi

# 优先用 sqlite3 在线备份（保证一致性）；无 sqlite3 时退化为文件复制
if command -v sqlite3 >/dev/null 2>&1; then
  sqlite3 "$DB" ".backup '$BACKUP_DIR/blackjack-$STAMP.db'"
  echo "[完成] 在线备份 → $BACKUP_DIR/blackjack-$STAMP.db"
else
  cp "$DB" "$BACKUP_DIR/blackjack-$STAMP.db"
  echo "[完成] 文件复制备份 → $BACKUP_DIR/blackjack-$STAMP.db"
fi

# 清理旧备份，保留最近 KEEP 份
ls -1t "$BACKUP_DIR"/blackjack-*.db 2>/dev/null | tail -n +$((KEEP+1)) | while read -r f; do
  rm -f "$f"
  echo "[清理] 删除旧备份 $f"
done

echo "[完成] 当前备份数：$(ls -1 "$BACKUP_DIR"/blackjack-*.db 2>/dev/null | wc -l | tr -d ' ')"
