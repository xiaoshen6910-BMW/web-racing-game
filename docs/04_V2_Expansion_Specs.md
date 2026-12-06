# 04. V2 版本扩展技术规约（玩法、环境、改装与轻社交）

## 0. 全局兼容性原则
- **继承 V1 核心约束**：继续保持“零外部 `.glb/.png/.mp3` 资产”，所有天气粒子、警车爆闪灯、轮毂模型、火焰颜色均通过 Three.js 几何体/材质与 Web Audio API 程序化生成。
- **存档平滑迁移（Save Migration）**：`SaveManager.ts` 读取旧版 `localStorage` 存档时，必须使用默认值合并（Merge）新增字段，严禁覆盖或清空玩家在 V1 已获得的金币、解锁车辆与最佳圈速纪录。

---

## 1. 数据结构扩展（扩展 `src/types/game.ts`）

```typescript
export type GameMode =
  | 'TIME_TRIAL'     // 计时赛
  | 'AI_RACE'        // AI 排位赛
  | 'ELIMINATION'    // 淘汰赛
  | 'DRIFT_ATTACK'   // 漂移积分王
  | 'HOT_PURSUIT'    // 警车通缉令
  | 'CHAMPIONSHIP';  // 生涯锦标赛

export type WeatherType = 'SUNSET_CLEAR' | 'MIDNIGHT_NEON' | 'HEAVY_RAIN';
export type WheelStyle = 'SPOKE_5' | 'MULTI_SPOKE' | 'AERO_DISC';
export type FlameColor = 'CYAN_BLUE' | 'NEON_PURPLE' | 'SOLAR_GOLD' | 'TOXIC_GREEN';

export interface ProTuningConfig {
  gripVsDrift: number;    // -1.0（极致漂移滑行） ~ +1.0（极致抓地过弯），默认 0
  accelVsTopSpeed: number;// -1.0（高加速短齿比） ~ +1.0（高极速长齿比），默认 0
}

export interface VisualCustomConfig {
  bodyColor: string;
  underglowColor: string; // 底盘霓虹灯颜色（'NONE' 表示关闭）
  wheelStyle: WheelStyle;
  flameColor: FlameColor;
}

export interface DailyBounty {
  id: string;
  dateKey: string;        // YYYY-MM-DD
  descriptionZh: string;
  descriptionEn: string;
  type: 'DRIFT_TIME' | 'WIN_RACE' | 'NEAR_MISS' | 'NO_NITRO_WIN';
  targetValue: number;
  currentValue: number;
  rewardCoins: number;
  claimed: boolean;
}

export interface ChampionshipState {
  tier: 'ROOKIE' | 'MASTER' | 'LEGEND';
  currentRound: number;   // 0 ~ 2（共3站）
  standings: { [racerId: string]: number }; // F1 积分累计 [25, 18, 15, 12, 10, 8]
}