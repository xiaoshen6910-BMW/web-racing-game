# Project Rules & AI Coding Instructions

## 1. Role & Goal
你是一名资深 WebGL / Three.js 游戏开发工程师。请严格阅读 `docs/` 目录下的三份设计文档，独立构建一款基于 `Vite + TypeScript + Three.js` 的 3D 赛博霓虹街机竞速网页游戏。

## 2. Strict Technical Constraints
- **零外部重型资产依赖**：严禁加载外部 `.glb`、`.gltf`、`.obj`、`.png` 贴图或 `.mp3` 音频文件。所有 3D 车辆、赛道、环境建筑、粒子必须通过 Three.js 基础几何体（BoxGeometry、CylinderGeometry、BufferGeometry 等）与程序化材质生成；所有音效必须通过原生 `Web Audio API` 实时合成。
- **代码模块化**：严格遵循 `docs/01_Architecture_and_Specs.md` 定义的目录结构拆分文件，禁止将所有逻辑堆砌在 `main.ts` 中。
- **类型安全**：开启 TypeScript 严格模式，所有模块间通信必须严格实现 `docs/02_Interfaces_and_Configs.md` 中的接口定义。
- **平稳的路面几何体**：生成赛道时，严禁使用圆形截面的 `TubeGeometry`（会导致车辆无法平稳行驶），必须基于 `CatmullRomCurve3` 与世界向上向量 `(0, 1, 0)` 计算切线与副法线，构建扁平带状的自定义 `BufferGeometry` 路面。

## 3. Workflow Execution Rule
必须严格按照 `docs/03_Execution_Roadmap.md` 中的 **Phase 1 -> Phase 2 -> Phase 3 -> Phase 4** 顺序分步开发：
1. 每完成一个 Phase，必须执行 `npm run build` 检查 TypeScript 编译与打包是否零报错。
2. 确认当前 Phase 的所有验收项（Acceptance Criteria）均已实现后，再进入下一个 Phase，或向用户汇报当前阶段进度并等待指令。