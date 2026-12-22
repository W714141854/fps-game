# 联机枪战原型（多人 FPS 网页游戏）

一个简单的多人联机第一人称射击网页游戏原型：Node.js + WebSocket（`ws` 包）做服务器，
前端单个 `index.html` 用 Three.js（CDN）渲染。所有人自动加入同一个大厅对局。

## 玩法

- WASD 移动，鼠标瞄准，左键射击
- 空格跳跃，Shift 疾跑，回车聊天，Esc 释放鼠标
- 血量 100，每枪 34 伤害（3 枪击杀），击杀计分，阵亡 3 秒后随机出生点重生
- 地图：地面 + 箱子掩体 + 围墙，可跳上箱子
- 其他玩家以彩色胶囊体 + 名字标签 + 血条显示，带射击曳光弹道和击杀播报

## 判定方式

服务器权威判定命中（简化版）：客户端上报射击方向，服务器用射线检测
（先算与掩体箱子的交点，再算与玩家胶囊体的交点，被掩体挡住则打不中），
命中后由服务器扣血、判击杀、安排重生并广播。玩家移动位置由客户端上报、服务器钳制在竞技场范围内
（原型取舍，未做移动反作弊）。

## 文件

- `server.js` — HTTP 静态服务 + WebSocket 游戏服务器，监听 `process.env.PORT || 3000`
- `index.html` — 前端（Three.js 走 cdnjs CDN，无需构建）
- `package.json` — 依赖 `ws`，启动命令 `node server.js`

## 本地运行

```bash
cd fps-game
npm install
npm start          # 或 node server.js
```

浏览器打开 http://localhost:3000 ，输入名字点「进入游戏」。
多人测试：开多个浏览器窗口/标签页，或让同一局域网的人访问 `http://你的局域网IP:3000`。

## 部署到 Render 免费档

1. 把 `fps-game/` 目录推到一个 GitHub 仓库（或用 Render 的手动部署）。
2. 打开 Render 控制台 → **New +** → **Web Service**，连接该仓库。
3. 配置：
   - **Runtime**：Node
   - **Build Command**：`npm install`
   - **Start Command**：`node server.js`
   - **Instance Type**：Free
4. 点 **Create Web Service**，等部署完成，用 Render 给的 `https://<服务名>.onrender.com` 地址打开即可游玩，
   把链接发给朋友就能一起进同一个大厅。
5. 前端会自动用 `wss://` 连接同域名 WebSocket，无需额外配置；服务器监听 Render 注入的 `PORT` 环境变量。

注意事项（免费档）：

- 闲置约 15 分钟后服务会休眠，第一个人打开时要等几十秒唤醒，属正常现象。
- 免费档每月 750 小时实例时长、带宽有限，适合朋友小规模联机（十几人量级）。
- 服务器在海外，延迟约 150–300ms，手感偏休闲，适合朋友间玩。
- 对局状态只存在内存里，服务重启/休眠后计分清零。
