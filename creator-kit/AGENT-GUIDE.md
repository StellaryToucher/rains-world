# Rain's World · 创作者一页纸接口说明

只需满足以下 4 条基础接口事实，美术风格、体量、建模方式（Blender / Three.js / 现成 GLB）与自定义特效全部自由发挥。

## 1. 目录与必填清单

- **场景包（Scene Pack）**：文件夹含 `scene.json`（必填 `schemaVersion: 1`、`id`、`name`、`spots` 至少 1 个落脚点）+ 可选 `.glb`/`.gltf`（`model.file`）和/或自定义 ESM 脚本（`render.adapter`）。如需绑定到特定世界地块，写入 `"worldMap": { "plot": { "<world-id>": "<plot-id>" } }`。
- **世界包（World Pack）**：文件夹含 `world.json`（必填 `schemaVersion: 1`、`id`、`name`、`districts`、`plots`、`walkNodes`、`walkEdges`；若做一体式可居住世界可定义 `spots` 并设 `plots: []`）+ 可选 `.glb`/`.gltf`（`model.file`）和/或自定义 ESM 脚本（`render.adapter`）。
- `templates/` 内含最小可跑通空壳，仅用于对照 JSON 结构。

## 2. 坐标与第一人称尺寸

- 物理单位：**Y 轴朝上，1 单位 = 1 米**。
- 第一人称视高 `1.58 m`、头顶 `1.74 m`：需要步入的门洞净宽 ≥ `1.1 m`、净高 ≥ `2.2 m`。
- 网格或材质名若包含 `glass`、`water`、`leaf` 等独立词会被视为装饰/水体不参与碰撞（要踩的地板请勿命名为 `glass`）。

## 3. 自定义脚本（`adapter.js`）与安全边界

- 场景包导出 `mount(params)`；世界包导出 `mountWorldMap(params)`（可直接基于 `mountDeclarativeWorldMap(params)` 扩展，也可完全自建 Three.js 场景）。
- **两条接口事实**：
  - `update(frame)` 与 `advance(frame)` 接收的是对象 `frame`（时间差为 `frame.dt`）。仅叠加动画只写 `update(frame)`；若覆写 `advance(frame)` 必须 `return { lighting, placement }`。
  - `mountDeclarativeWorldMap(params)` 默认挂有宿主光影；若完全自管全局光，可传 `{ ...params, lighting: { sunI: 0, hemiI: 0, bounceI: 0, sunCastShadow: false } }`。一体式世界若想复用宿主剖视 UI，可在 `createWorldMapShell` `hooks` 中声明 `capabilities` 与 `setView`/`setWalls`/`setRoof`（见 `docs/WORLD-PACK-SDK.md`）。
- **Coopanion CSP 允许导入**：`three`（r187）、`three/addons/{controls/OrbitControls,loaders/GLTFLoader,loaders/DRACOLoader,environments/RoomEnvironment,geometries/RoundedBoxGeometry,utils/BufferGeometryUtils,utils/SkeletonUtils,libs/meshopt_decoder.module}.js`、`world-sdk`、`scene-sdk`（或 `/js/scenes/generic-scene-adapter.js`），以及包内相对路径 `./`/`../`。
- **安全与体积边界**：资源包内自包含，禁外网/远程 `fetch`、`eval`、`new Function`、`blob:` Worker、`URL.createObjectURL`、原生 Wasm，禁 `.cjs`/`.html`/隐藏文件，清单勿写 `render.trusted`。ZIP ≤ `40 MiB`（单文件 ≤ `16 MiB`）。

## 4. 打包交付

- 只在解压后的工具包目录内工作，**不要擅自操控用户桌面/Coopanion 或直接写入 Coopanion 目录**。
- 完成后运行 `node tools/pack-check.mjs <pack-dir> --pack <out.zip>`：修完所有 `ERROR`（`WARN` 仅作参考，有意设计可保留），将 `.zip` 路径交给用户导入即可。

---

> **按需查阅的字典**：高级字段（渡轮、多层剖面屋、完整三时段灯光表、精确跳跃/碰撞正则）见 `docs/SCENE-PACK-SDK.md`、`docs/WORLD-PACK-SDK.md` 或 `FIRST-PERSON-GUIDE.md`。
