### 文件 3：`docs/02_Interfaces_and_Configs.md`

```markdown
# 02. 数据结构与配置规范

## 1. 核心 TypeScript 接口（`src/types/game.ts`）

```typescript
export type GameState = 'MENU' | 'COUNTDOWN' | 'RACING' | 'FINISHED';
export type GameMode = 'TIME_TRIAL' | 'AI_RACE';

export interface CarConfig {
  id: string;
  name: string;
  archetype: 'BALANCED' | 'SPEED' | 'DRIFT';
  baseMaxSpeed: number;      // 基础极速（单位：m/s，建议 55 ~ 68）
  baseAcceleration: number;  // 基础加速度（单位：m/s²，建议 22 ~ 30）
  baseHandling: number;      // 转向灵敏度（建议 2.0 ~ 2.8）
  driftFactor: number;       // 漂移蓄力与侧滑倍率（建议 1.0 ~ 1.4）
  primaryColor: string;
  accentColor: string;
  unlockCost: number;
}

export interface TrackConfig {
  id: string;
  name: string;
  difficulty: 1 | 2 | 3;
  roadWidth: number;         // 赛道总宽度（建议 16 ~ 22）
  laps: number;              // 默认 3 圈
  skyColor: string;
  fogColor: string;
  roadColor: string;
  neonColor: string;
  controlPoints: [number, number, number][]; // 闭合样条控制点 [x, y, z]
  boostPadProgress: number[]; // 加速带所在赛道进度位置 [0.0 ~ 1.0]
}

export interface RacerState {
  id: string;
  name: string;
  isPlayer: boolean;
  position: { x: number; y: number; z: number };
  heading: number;
  speed: number;
  nitro: number;             // 0 ~ 100
  isDrifting: boolean;
  isBoosting: boolean;
  driftCharge: number;
  lap: number;               // 当前圈数（1 ~ totalLaps）
  splineProgress: number;    // 当前圈内进度 [0.0 ~ 1.0]
  totalProgress: number;     // 累计总进度（lap + splineProgress，用于实时排名）
  lapTimes: number[];        // 每圈耗时（毫秒）
  finished: boolean;
  finishTime: number;
}

export interface GhostFrame {
  time: number;              // 相对起跑时间戳（ms）
  x: number;
  y: number;
  z: number;
  heading: number;
}

export interface PlayerSaveData {
  coins: number;
  unlockedCars: string[];
  selectedCarId: string;
  selectedColor: string;
  upgrades: {
    [carId: string]: {
      engineLevel: number;   // 1 ~ 5（每级 +3% 极速与加速度）
      tiresLevel: number;    // 1 ~ 5（每级 +4% 转向与漂移蓄力）
      nitroLevel: number;    // 1 ~ 5（每级 +5% 氮气充能效率）
    };
  };
  bestLapRecords: {
    [trackId: string]: {
      timeMs: number;
      ghostFrames: GhostFrame[];
    };
  };
}
2. 预设车辆配置（src/config/cars.ts）
请实现以下 3 款差异化车辆：

Spectra GT（均衡型）：baseMaxSpeed: 60, baseAcceleration: 26, baseHandling: 2.4, driftFactor: 1.1, primaryColor: '#00f0ff', unlockCost: 0（默认解锁）。

Valkyrie X（极速型）：baseMaxSpeed: 67, baseAcceleration: 23, baseHandling: 2.1, driftFactor: 1.0, primaryColor: '#ff2a85', unlockCost: 500。

Kitsune R（漂移型）：baseMaxSpeed: 58, baseAcceleration: 28, baseHandling: 2.8, driftFactor: 1.35, primaryColor: '#ffbe0b', unlockCost: 800。

3. 预设赛道控制点（src/config/tracks.ts）
设计 3 条闭合环形赛道（控制点首尾平滑衔接，避免自交）：

霓虹都市（Neon Metropolis）：难度 1，roadWidth: 20，大半径高速椭圆加两个宽阔 S 弯，Y 轴平坦（y = 0），赛博蓝紫配色。

落日海岸（Sunset Coastline）：难度 2，roadWidth: 18，包含连续高速弯道与轻微起伏（y 在 0 ~ 8 之间平滑过渡），落日橙粉配色。

云端山道（Skyline Touge）：难度 3，roadWidth: 16，包含急发卡弯（Hairpin）与大落差坡道（y 在 0 ~ 18 之间起伏），翠绿与金色霓虹配色。


---

### 文件 4：`docs/03_Execution_Roadmap.md`

```markdown
# 03. 分阶段开发路线与验收标准

## Phase 1：基础工程与核心驾驶手感原型
**目标**：搭建可运行的 3D 赛车驾驶闭环。
- **任务清单**：
  1. 初始化 Vite + TypeScript 项目，安装 `three` 与 `@types/three`。
  2. 实现 `TrackBuilder.ts`：根据控制点生成扁平沥青路面、发光路肩、半透明护栏及网格地面背景。
  3. 实现 `CarMesh.ts`：用低多边形几何体拼装主角赛车，支持车轮转动与前轮转向偏转。
  4. 实现 `Physics.ts` 与 `CameraRig.ts`：支持 `WASD / 方向键` 驾驶、`Space` 漂移侧滑与出弯小喷、赛道护栏防穿模约束，以及平滑跟随的动态追尾相机。
- **验收标准**：浏览器打开后，赛车可流畅在闭合环形赛道行驶、漂移过弯不穿出护栏，追尾镜头跟随自然，`npm run build` 无报错。

## Phase 2：氮气系统、粒子特效与 Web Audio 合成音效
**目标**：补全“漂移 -> 充能 -> 氮气喷射”核心爽感与视听反馈。
- **任务清单**：
  1. 在赛道上生成发光加速带（Boost Pads），压过时触发瞬时加速与充能。
  2. 完善 `Physics.ts` 的氮气系统（`Shift` 触发）与动态相机 FOV 缩放、屏幕边缘速度线特效。
  3. 在 `CarMesh.ts` 中加入双排气管动态尾焰、漂移轮胎烟雾粒子以及地面轮胎印对象池。
  4. 实现 `SynthAudio.ts`：首次按键交互后解锁 `AudioContext`，实时合成随车速变化的引擎轰鸣声、漂移胎噪与氮气喷射音效（附带静音开关）。
  5. 实现基础 `HudManager.ts`：显示实时时速（KM/H）、氮气进度条与左上角实时 2D 小地图。
- **验收标准**：漂移有烟雾、轮胎印与摩擦音效；氮气喷射有尾焰、FOV 拉伸与速度感；小地图准确反映车辆在赛道上的实时位置。

## Phase 3：完整比赛循环、AI 对手与幽灵车系统
**目标**：形成完整的单局竞速对局体验。
- **任务清单**：
  1. 实现 `3 - 2 - 1 - GO!` 起跑倒计时状态机与起跑线跨线圈数判定（包含防逆行作弊校验，必须按顺序经过赛道分段检查点）。
  2. 实现 `BotDriver.ts`：在排位赛模式下生成 5 辆不同涂装与性能的 AI 赛车，沿赛道样条线行驶，入弯自动减速，遇到前方车辆时自动切换横向偏移量（`lateralOffset`）进行超车。
  3. 实现 `GhostRecorder.ts`：在计时赛模式下录制玩家单圈轨迹，破纪录后存入 `localStorage`，下次挑战时生成半透明幽灵车同步回放。
  4. 完善比赛结算界面：展示最终排名、总耗时、单圈最快纪录、获得的金币奖励，支持“重新开始”或“返回主菜单”。
- **验收标准**：完整跑完 3 圈后正常弹出结算面板；AI 车辆能正常过弯并具有一定竞争性；计时赛幽灵车能准确复现历史最佳路线。

## Phase 4：车库系统、多赛道切换与移动端适配
**目标**：完善局外养成系统与全平台可用性。
- **任务清单**：
  1. 实现赛博朋克风格主菜单：支持模式选择（计时赛 / AI 排位赛）、3 条赛道预览切换、3 款车辆选择。
  2. 实现车库改装与存档（`localStorage`）：消耗比赛金币解锁新车、自定义车身主色调、升级引擎/轮胎/氮气等级（每级实时反映到车辆属性面板与实际物理参数中）。
  3. 移动端触控适配：当检测到触摸屏或窄屏设备时，在屏幕左下角显示左右转向虚拟按钮，右下角显示漂移与氮气虚拟按钮。
- **验收标准**：刷新页面后金币、车辆解锁与升级进度、赛道最快纪录均持久保留；切换不同赛道与升级车辆后手感有明显差异。