# Render 免费版部署指南（完整步骤）

> 目标：把三合一棋牌网站部署到 Render，获得**固定公网网址**，异地玩家可访问。
> 前置：一个 GitHub 账号 + 一个 Render 账号（都免费，注册约 5 分钟）。

---

## 一、准备工作（需要你手动完成，约 10 分钟）

### 1. 注册 GitHub（如果已有则跳过）
- 打开 https://github.com/signup
- 用邮箱注册，验证邮箱即可。

### 2. 注册 Render
- 打开 https://render.com
- 点「Get Started」，**直接用 GitHub 账号登录**（推荐，这样 Render 能直接读取你的仓库）。

### 3. 把项目代码推送到 GitHub
这是关键一步，Render 需要从 GitHub 拉代码。需要你在电脑上：

```bash
# 进入项目目录
cd C:/Users/lyg67/WorkBuddy/2026-12-25-22-21-01

# 初始化 git（如果还没有）
git init
git add -A
git commit -m "三合一棋牌网站：21点+德州扑克+斗地主"

# 在 GitHub 网页上新建一个空仓库（如 blackjack），然后：
git remote add origin https://github.com/你的用户名/blackjack.git
git branch -M main
git push -u origin main
```

> ⚠️ 注意：`data/`、`node_modules/`、`.env` 已在 `.gitignore` 里，不会上传（正确，数据库由 Render 的 PostgreSQL 提供，不依赖本地 data）。

---

## 二、Render 一键部署（Blueprint 方式）

项目根目录已经放好 `render.yaml`，用它一键部署：

1. Render 控制台 → 点右上角 **New +** → **Blueprint**
2. 选择你刚推送的 GitHub 仓库
3. Render 会自动读取 `render.yaml`，识别出：
   - **Web 服务 `blackjack`**（Node.js，后端 + 前端托管）
   - **PostgreSQL 数据库 `blackjack-db`**（免费版）
4. 点 **Apply** / **Create**，等待构建（首次约 5-10 分钟）

构建完成后，Render 会给你一个网址：`https://blackjack-xxxx.onrender.com`

**这就是你的固定公网网址**，把 `https://blackjack-xxxx.onrender.com` 发给异地玩家，他们就能玩了。

---

## 三、部署后要改的配置

### 1. 管理员密码
`render.yaml` 里默认 `ADMIN_PASSWORD=admin123456`，**上线后务必改掉**：
- Render 控制台 → 你的 Web 服务 → Environment → 找到 `ADMIN_PASSWORD` → 点 Edit 改成你自己的密码。

### 2. JWT_SECRET
已在 `render.yaml` 里用 `generateValue: true` 自动生成，无需手动改。

### 3. 狼王充值密码
`GRANT_PASSWORD=34114`，可按需修改。

---

## 四、免费版的重要限制（务必知道）

| 限制 | 影响 | 应对 |
|---|---|---|
| **无流量时 15 分钟休眠** | 首次访问要等约 30-60 秒冷启动 | 免费版正常现象，朋友打开时稍等即可 |
| 免费 PostgreSQL 约 1GB | 够小规模使用 | 够用 |
| 免费额度每月 750 小时 | 够单个服务 7×24 | 够用 |

> 如果想消除「休眠」问题，可升级到 Render 的付费 Starter（$7/月），或改用国内轻量服务器。

---

## 五、技术改动说明（已完成，无需你操作）

为了让项目能跑在 Render 上，我已经完成了以下改造：

1. **PostgreSQL 兼容**：`db.ts` 自动把 SQLite 的 `datetime('now')` 转成 `CURRENT_TIMESTAMP`，`?` 占位符转 `$n`；`rooms.ts` 的 `INSERT OR IGNORE/REPLACE` 改成 `ON CONFLICT` 语法（两边兼容）。
2. **单服务托管**：后端 Express 自动托管前端 `client/dist` 构建产物 + SPA fallback，一个服务一个网址。
3. **render.yaml**：一键部署配置（Web 服务 + PostgreSQL）。
4. **pg 依赖**：已安装。

本地 SQLite 开发模式不受影响，仍然能正常跑。

---

## 六、常见问题

**Q：部署后打不开？**
A：先看 Render 的 Logs（服务日志），常见是构建失败或环境变量缺失。把日志发给我，我帮你定位。

**Q：网址能固定吗？**
A：能，`https://blackjack-xxxx.onrender.com` 这个网址永久不变（免费版也不会变）。

**Q：能绑定自己的域名吗？**
A：能，Render 支持自定义域名，需要你买一个域名（约 ¥30-80/年），在 Render 的 Settings → Custom Domain 里配置。

**Q：数据会丢吗？**
A：不会，数据存在 Render 的 PostgreSQL（独立于服务），服务重启/休眠都不丢。

---

## 需要我帮你做什么？

如果上述步骤里任何一步卡住（尤其 GitHub 推送、Render 部署报错），把截图或报错信息发给我，我帮你解决。
