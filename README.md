# 🃏 多人联机 21 点（Blackjack）完整版

一个功能完整的多人实时联机 21 点游戏，支持多房间、多玩家实时对战、服务端权威结算、观战、聊天、管理后台、成就系统等。

> ⚠️ 本游戏使用**虚拟筹码**，仅供娱乐，不涉及真实金钱交易。

---

## 一、技术栈与架构

| 层 | 技术 |
|---|---|
| 前端 | React 18 + Vite 5 + TypeScript + Tailwind CSS |
| 后端 | Node.js + TypeScript + Express + Socket.IO |
| 数据库 | SQLite（开发）/ PostgreSQL（生产） |
| 认证 | JWT + 游客会话 |
| 实时通信 | Socket.IO（WebSocket + 房间机制） |
| 部署 | Docker Compose 一键启动 |

### 架构说明

```
浏览器 A/B/C（多设备）
      │  Socket.IO (WebSocket)
      ▼
┌─────────────────────────────────┐
│  Express + Socket.IO 服务端       │
│  ├─ 认证（JWT / 游客）            │
│  ├─ 房间管理（多房间/多桌）        │
│  ├─ 牌局状态机（服务端权威）        │
│  ├─ 结算引擎（赔率/保险/分牌）      │
│  ├─ 聊天/社交                    │
│  └─ 管理 API                    │
└──────────────┬──────────────────┘
               ▼
        SQLite / PostgreSQL
```

**服务端权威原则**：洗牌、发牌、行动判定、点数计算、胜负结算全部在服务端完成，前端仅负责展示与发送操作指令，客户端无法篡改牌堆和结果。

---

## 二、项目目录结构

```
blackjack-multiplayer/
├── package.json              # 根 workspace 配置
├── docker-compose.yml        # 一键部署
├── .env.example              # 环境变量模板
├── server/                   # 后端
│   ├── Dockerfile
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── index.ts          # 入口
│       ├── config/index.ts   # 配置
│       ├── db/
│       │   ├── db.ts         # 数据库抽象层（SQLite/PostgreSQL）
│       │   ├── schema.sql    # 建表 SQL
│       │   └── migrate.ts    # 迁移脚本
│       ├── game/
│       │   ├── types.ts      # 类型定义
│       │   ├── cards.ts      # 牌/点数/洗牌
│       │   ├── Room.ts       # 房间 + 状态机 + 结算
│       │   └── RoomManager.ts# 房间管理器
│       ├── middleware/
│       │   ├── auth.ts       # JWT 认证
│       │   ├── validate.ts   # 输入校验
│       │   └── filter.ts     # 聊天过滤
│       ├── routes/
│       │   ├── auth.ts       # 认证/用户/任务/成就/排行
│       │   ├── rooms.ts      # 房间/好友/举报/公告
│       │   └── admin.ts      # 管理后台 API
│       └── ws/socket.ts      # Socket.IO 事件
├── client/                   # 前端
│   ├── Dockerfile
│   ├── nginx.conf
│   ├── index.html
│   ├── vite.config.ts
│   ├── tailwind.config.js
│   └── src/
│       ├── main.tsx / App.tsx
│       ├── index.css
│       ├── types/index.ts
│       ├── lib/（api.ts / socket.ts / game.ts / sound.ts）
│       ├── store/（auth.ts / game.ts）
│       ├── components/PlayingCard.tsx
│       └── pages/（LoginPage / LobbyPage / GamePage / HelpPage / ProfilePage / AdminPage）
```

---

## 三、快速启动（开发模式）

### 前置要求
- Node.js ≥ 18（推荐 20）
- npm

### 1. 安装依赖

```bash
# 在项目根目录
npm install
```

### 2. 配置环境变量

```bash
cp .env.example .env
# 编辑 .env，至少修改 JWT_SECRET
```

### 3. 启动（同时启动前后端）

```bash
npm run dev
```

- 前端：http://localhost:5173
- 后端：http://localhost:3001
- 健康检查：http://localhost:3001/health

也可以分开启动：

```bash
npm run dev:server   # 仅后端
npm run dev:client   # 仅前端
```

### 4. 管理员账号

首次启动自动创建：
- 邮箱：`admin@blackjack.com`（用户名 `admin`）
- 密码：`admin123456`

登录后可访问 http://localhost:5173/admin 管理后台。

---

## 四、Docker Compose 一键部署（生产）

```bash
# 1. 复制环境变量
cp .env.example .env

# 2. 编辑 .env，修改 JWT_SECRET 和数据库密码

# 3. 构建并启动
docker compose up -d --build

# 4. 查看日志
docker compose logs -f server
```

启动后访问：
- 前端：http://localhost:8080
- 后端 API：http://localhost:3001

默认使用 SQLite（`./data/blackjack.db`）。要使用 PostgreSQL，在 `.env` 中设置：

```
DB_TYPE=postgres
DATABASE_URL=postgres://postgres:postgres@postgres:5432/blackjack
```

---

## 五、环境变量清单

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `3001` | 后端端口 |
| `JWT_SECRET` | - | JWT 密钥（**生产必须改**） |
| `DB_TYPE` | `sqlite` | `sqlite` 或 `postgres` |
| `SQLITE_PATH` | `./data/blackjack.db` | SQLite 文件路径 |
| `DATABASE_URL` | - | PostgreSQL 连接串 |
| `CLIENT_ORIGIN` | `http://localhost:5173` | CORS 白名单 |
| `ADMIN_EMAIL` | `admin@blackjack.com` | 管理员邮箱 |
| `ADMIN_PASSWORD` | `admin123456` | 管理员密码 |

---

## 六、WebSocket 事件协议清单

### 客户端 → 服务端（emit）

| 事件 | 参数 | 说明 |
|---|---|---|
| `lobby:listRooms` | 无 | 获取房间列表 |
| `room:join` | `{ roomId? , code?, password?, asSpectator? }` | 加入房间（含回调） |
| `room:leave` | 无 | 离开房间 |
| `room:reconnect` | `{ roomId }` | 断线重连恢复 |
| `game:startBetting` | 无 | 房主开始下注 |
| `game:bet` | `{ amount }` | 下注（含回调） |
| `game:action` | `{ action }` | 行动：`hit/stand/double/split/surrender` |
| `game:insurance` | `{ take }` | 是否买保险（含回调） |
| `chat:send` | `{ content, type? }` | 发送聊天 |

### 服务端 → 客户端（on）

| 事件 | 数据 | 说明 |
|---|---|---|
| `room:state` | `PublicGameState` | 房间完整状态（高频广播） |
| `room:list` | `RoomInfo[]` | 房间列表 |
| `lobby:online` | `number` | 大厅在线人数 |
| `chat:message` | `ChatMessage` | 聊天消息 |
| `system:message` | `{ type, content }` | 系统消息 |
| `game:settlement` | `{ results }` | 结算结果 |

### 连接认证

Socket.IO 连接时通过 `auth.token` 传递 JWT：

```js
io('/', { auth: { token: 'your-jwt' } });
```

---

## 七、牌局状态机与结算规则

### 状态机

```
        ┌──────────┐
        │   idle   │ 空闲（等待开始）
        └────┬─────┘
             │ startBetting
             ▼
        ┌──────────┐
        │ betting  │ 下注阶段（超时自动最小注）
        └────┬─────┘
             │ 全员下注完成 / 超时
             ▼
        ┌──────────┐
        │ dealing  │ 发牌（各2张，庄家1明1暗）
        └────┬─────┘
             │ 庄家明牌为 A？
        ┌────┴─────────┐
        ▼              ▼
  ┌──────────┐   ┌──────────┐
  │insurance │   │ acting   │
  │ 保险阶段 │   │ 玩家行动 │
  └────┬─────┘   └────┬─────┘
       │ 结算庄家BJ或继续
       │              │ 所有玩家行动完成
       └──────┬───────┘
              ▼
        ┌──────────┐
        │ dealer   │ 庄家行动（<17 要牌）
        └────┬─────┘
             ▼
        ┌──────────┐
        │settlement│ 结算
        └────┬─────┘
             │ 6 秒后
             ▼
        betting（下一局）
```

### 核心规则

- **点数**：2-10 按面值，J/Q/K 计 10，A 计 1 或 11（自动取优）
- **Blackjack**：首两张 A+10点牌，赔率 3:2
- **爆牌**：点数 > 21，立即判负
- **庄家规则**：16 点及以下必须要牌，17 点及以上停牌
- **分牌**：两张同点数牌可拆（最多 4 手），分牌后的 A+10 不算 Blackjack（按 21 点 1:1）
- **加倍**：首两张牌时可加倍，加注后再拿一张牌自动停牌
- **投降**：首两张牌时可投降，退还一半本金
- **保险**：庄家明牌 A 时可买（下注额一半），庄家 Blackjack 时按 2:1 赔付
- **多副牌**：默认 6 副牌洗牌，剩余 < 25% 自动重新洗牌

### 赔率表

| 结果 | 赔率 |
|---|---|
| 普通获胜 | 1:1 |
| Blackjack | 3:2 |
| 保险 | 2:1 |
| 平局 | 退还本金 |
| 投降 | 退还一半本金 |

### 超时与托管

- 下注超时：30 秒未下注自动按最小注下注
- 行动超时：30 秒未行动自动托管（<17 要牌，否则停牌）
- 断线：断线玩家自动托管，重连后恢复牌局

---

## 八、联机测试步骤（验收标准）

### 测试 1：双浏览器联机对战

1. 启动项目（`npm run dev`）
2. 打开浏览器 A 访问 http://localhost:5173，注册/游客登录
3. 打开浏览器 B（或无痕窗口）访问同一地址，用另一个账号登录
4. 浏览器 A 点击「创建房间」，记录 6 位房间码
5. 浏览器 B 点击「输入房间码加入」，输入房间码
6. 两边都进入牌桌，浏览器 A（房主）点击「开始游戏」
7. 双方进入下注阶段，分别下注
8. 双方下注完成后自动发牌，轮流行动
9. 验证：要牌/停牌/加倍/分牌/保险/投降按钮可用，行动实时同步
10. 结算后检查双方筹码正确增减
11. 6 秒后自动开始下一局

### 测试 2：聊天实时性

- 在浏览器 A 发送消息，浏览器 B 应立即看到

### 测试 3：断线重连

- 浏览器 B 关闭标签页再重新打开，重新加入房间，应恢复牌局状态

### 测试 4：管理后台

- 用管理员账号登录，访问 /admin，查看用户、房间、日志、统计

### 测试 5：观战

- 第 3 个浏览器用房间码加入已满的房间，应进入观战模式

---

## 九、测试清单

- [ ] 注册/登录/游客模式
- [ ] 创建房间、房间码加入、密码房间
- [ ] 下注（最小/最大/筹码不足校验）
- [ ] 发牌（庄家暗牌）
- [ ] 要牌/停牌/加倍/分牌/投降/保险
- [ ] Blackjack 判定与 3:2 赔率
- [ ] 爆牌判定
- [ ] 庄家规则要牌/停牌
- [ ] 平局退还本金
- [ ] 筹码正确结算
- [ ] 超时自动托管
- [ ] 断线重连恢复
- [ ] 聊天实时同步
- [ ] 聊天敏感词过滤
- [ ] 观战模式
- [ ] 排行榜/成就/每日任务
- [ ] 管理后台用户封禁/筹码调整
- [ ] 审计日志记录

---

## 十、常见问题（FAQ）

**Q1：`npm install` 报错（better-sqlite3 编译失败）？**
A：better-sqlite3 需要编译原生模块，Windows 需要安装 Visual Studio Build Tools 或 Python。可改用 PostgreSQL（`DB_TYPE=postgres`）避免原生编译，或用 Node 20+（有预编译二进制）。

**Q2：两个浏览器无法实时同步？**
A：确认后端已启动，且前端通过 Vite 代理 `/socket.io` 转发到后端（默认已配置）。检查浏览器控制台是否有 WebSocket 连接错误。

**Q3：跨设备访问（手机+电脑）？**
A：开发模式需要把 `CLIENT_ORIGIN` 设置为实际访问地址，或使用 Docker 部署后用 `http://服务器IP:8080` 访问。局域网设备需用电脑的局域网 IP 而非 localhost。

**Q4：如何重置数据库？**
A：删除 `./data/blackjack.db` 后重启服务即可（会自动重新建表）。

**Q5：如何修改每桌最大玩家数？**
A：修改 `server/src/config/index.ts` 中的 `maxPlayers`（默认 6），或在创建房间时选择。

**Q6：筹码不足还能玩吗？**
A：可以每天登录领 500 筹码，或在个人中心充值虚拟筹码。

---

## 十一、安全说明

- 服务端权威：牌堆、发牌、结算全部服务端计算，客户端无法作弊
- JWT 认证 + 游客会话隔离
- 输入校验：下注金额、昵称、聊天内容均有校验
- 限流：全局 API 限流（300 次/分钟）
- 聊天敏感词过滤
- 审计日志：登录、下注、结算、管理操作全程记录
- 举报与屏蔽机制

> 免责声明：本项目仅供学习与技术演示，不用于任何真实赌博。请遵守当地法律法规。
