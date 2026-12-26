# 常驻网站与外网部署方案

> 目标：让 21 点（及后续德州扑克/斗地主）网站**持续可访问**，支持公网访问、数据持久化、重启恢复、备份。

---

## 一、当前形态评估

项目**已经满足**常驻的核心要求，无需重新架构：

| 常驻要求 | 现状 | 是否满足 |
|---|---|---|
| 数据持久化 | SQLite 文件（`data/blackjack.db`）+ PostgreSQL 可选 | ✅ |
| 对局记录落库 | `game_rounds` / `hand_history` 表 | ✅ |
| 服务重启可恢复 | 数据在磁盘，重启后从 DB 读取 | ✅ |
| 健康检查接口 | `GET /health` | ✅ |
| 进程守护 | `docker-compose` `restart: unless-stopped` | ✅ |
| 备份方案 | **缺失** | ❌ 需补 |

**唯一缺口是「自动备份」和「公网访问」**，下面补齐。

---

## 二、公网部署方案（三种，按推荐度排序）

### 方案 A：云服务器 + Docker（推荐，最可控）

1. 租一台云服务器（腾讯云/阿里云轻量服务器即可，2C2G 够用）。
2. 服务器上安装 Docker + Docker Compose。
3. 上传本项目，配置 `.env`（改 `JWT_SECRET`、`ADMIN_PASSWORD`、`CLIENT_ORIGIN`）。
4. 启动：
   ```bash
   docker compose up -d --build
   ```
5. 前端 Nginx 监听 80 端口，后端监听 3001。配置反向代理或直接用 Nginx 转发 `/api` 和 `/socket.io` 到后端。
6. 域名解析到服务器 IP，开启 80/443 端口，用 Let's Encrypt 配 HTTPS。

**优点**：完全可控、持久化、可备份、成本低（约 ¥50-100/月）。

### 方案 B：现成 PaaS（最快，适合演示）

- **Railway / Render / Fly.io**：直接连 GitHub 仓库，自动构建部署，自动提供公网 HTTPS 域名。
- 数据库用其托管的 PostgreSQL（本项目的 `DB_TYPE=postgres` 已支持）。
- 把 `DATABASE_URL`、`JWT_SECRET` 等写入平台的环境变量即可。

**优点**：零运维、几分钟上线；**缺点**：免费额度有限，数据在第三方。

### 方案 C：内网穿透（临时，适合小范围测试）

- 用 **Cloudflare Tunnel / frp / ngrok** 把本地服务映射到公网域名。
- 适合给朋友临时演示，不适合长期生产。

---

## 三、备份方案（必做）

### 自动备份脚本（SQLite）

已提供 `scripts/backup.sh`（Linux/macOS）与 `scripts/backup.ps1`（Windows），核心逻辑：
1. 用 SQLite 的在线备份 API 或直接复制 `.db` 文件（先 `VACUUM INTO` 保证一致性）。
2. 保留最近 N 份，自动清理旧备份。

### 手动备份命令

```bash
# SQLite 在线备份（不中断服务）
sqlite3 data/blackjack.db ".backup backup/blackjack-$(date +%Y%m%d).db"
```

### 定时备份（Linux crontab）

```cron
# 每天凌晨 3 点备份
0 3 * * * /path/to/scripts/backup.sh
```

### PostgreSQL 备份

```bash
pg_dump "$DATABASE_URL" -Fc > backup/blackjack-$(date +%Y%m%d).dump
```

---

## 四、重启与恢复

- **重启**：`docker compose restart`（数据不丢，SQLite/PostgreSQL 卷已挂载）。
- **恢复**：停止服务 → 用备份 `.db` 覆盖 `data/blackjack.db` → 重启。
- **健康检查**：`curl http://<域名>/health` 应返回 `{"ok":true}`。

---

## 五、环境变量清单（生产必改）

| 变量 | 说明 | 生产建议 |
|---|---|---|
| `JWT_SECRET` | JWT 签名密钥 | 必改，随机 32+ 字符 |
| `ADMIN_PASSWORD` | 管理员密码 | 必改 |
| `DB_TYPE` | `sqlite` 或 `postgres` | 生产建议 `postgres` |
| `DATABASE_URL` | PostgreSQL 连接串 | 生产必填 |
| `CLIENT_ORIGIN` | 前端域名 | 改为实际域名 |
| `GRANT_PASSWORD` | 狼王密码充值密码 | 可改 |

---

## 六、本机当前运行状态

- 前端 `http://localhost:5173`（局域网 `http://<电脑IP>:5173`）
- 后端 `http://localhost:3001`
- 局域网手机访问：连同一 WiFi，访问 `http://<电脑IP>:5173`

> 若要我现在就帮你**实际部署到公网**，需要你提供：云服务器（或 Railway/Render 账号），或确认使用内网穿透方案。我会据此执行具体部署。
