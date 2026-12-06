# 01. 系统架构与核心技术规约

## 1. 技术栈与目录结构
- **构建工具**：Vite + TypeScript（Vanilla TS，无需引入 React/Vue，UI 层使用原生 DOM + CSS3 覆盖层实现高性能 HUD）。
- **核心依赖**：`three`、`@types/three`（物理引擎自研轻量级街机动力学，不引入 Cannon/Ammo 等重型物理库以保证 60FPS 流畅度与可控手感）。

```text
web-racing-game/
├── index.html                  # 包含 WebGL Canvas 容器与科幻风 HUD / 菜单 DOM 结构
├── src/
│   ├── style.css               # 霓虹 HUD 样式、速度线遮罩动画、移动端虚拟按键布局
│   ├── main.ts                 # 游戏主循环（Fixed Timestep 物理更新 + 渲染）与全局状态机
│   ├── types/
│   │   └── game.ts             # 全局接口与类型定义（见 02 文档）
│   ├── config/
│   │   ├── cars.ts             # 3款预设车辆参数与涂装配置
│   │   └── tracks.ts           # 3条闭合赛道样条控制点与环境光主题
│   ├── core/
│   │   ├── Physics.ts          # 街机车辆动力学、漂移状态机、氮气推进与赛道边界约束
│   │   ├── TrackBuilder.ts     # 样条扁平路面生成、路肩护栏、加速带、起跑线与小地图坐标投影
│   │   ├── CarMesh.ts          # 程序化低多边形赛车组装、车轮转向/滚动、尾焰与漂移烟雾粒子池
│   │   └── CameraRig.ts        # 动态追尾相机（随速度插值拉大 FOV、漂移侧倾、碰撞震动）
│   ├── ai/
│   │   ├── BotDriver.ts        # AI 对手循迹算法、弯道预减速与横向避让
│   │   └── GhostRecorder.ts    # 计时赛幽灵车轨迹录制与插值回放
│   ├── audio/
│   │   └── SynthAudio.ts       # Web Audio API 引擎声浪合成器与漂移/氮气/碰撞音效
│   └── ui/
│       └── HudManager.ts       # 仪表盘刷新、2D Canvas 实时小地图、车库改装与 localStorage 存档