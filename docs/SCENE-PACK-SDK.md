# 雨的世界（Rain's World） · 场景包 SDK

场景壳运行 Three.js **0.187.0（r187）**，浏览器需支持 WebGL2。壳页的 import map 指向本机 vendor：

```json
{ "imports": { "three": "./vendor/three/three.module.js", "three/addons/": "./vendor/three/addons/" } }
```

可用模块在 `vendor/three/addons/` 下：

| 路径 | 用途 |
|---|---|
| `controls/OrbitControls.js` | 轨道相机控制 |
| `geometries/RoundedBoxGeometry.js` | 圆角盒体 |
| `loaders/GLTFLoader.js` | glTF 2.0 模型 |
| `loaders/DRACOLoader.js` | Draco 压缩模型，解码器在 `/vendor/three/addons/libs/draco/gltf/` |
| `libs/meshopt_decoder.module.js` | `MeshoptDecoder` |
| `environments/RoomEnvironment.js` | 室内反射环境 |
| `utils/BufferGeometryUtils.js`、`utils/SkeletonUtils.js` | 几何与骨架工具 |

请依赖壳提供的本地模块。开发与发布都应避免外部 CDN。零脚本加载器接入了 Draco 和 Meshopt（未内置 `.ktx2` / Basis 转码器）；导出零脚本 `.glb` / `.gltf` 场景时请优先使用 PNG、JPEG 或 WebP 贴图。

## 1. 零脚本场景（推荐）

将 Blender 等工具导出的 glTF 2.0 模型与清单放到同一目录。GLB 可把几何和贴图打包为单文件。使用文本 `.gltf` 时，将模型引用的 `.bin` 和贴图一并保留，路径相对模型文件且留在包内。文件名区分大小写的部署需与引用完全一致。可以另放 `cover.png`、`cover.jpg` 或 `cover.webp` 作为导入缩略图。

```text
little-cafe/
  scene.json
  room.glb
```

```json
{
  "schemaVersion": 1,
  "id": "little-cafe",
  "name": { "zh": "窗边咖啡馆", "en": "Window Cafe" },
  "model": { "file": "room.glb", "centerXZ": true, "groundY": 0 },
  "camera": { "position": [7, 5, 8], "target": [0, 1, 0], "fov": 35 },
  "bounds": { "min": [-4, 0, -4], "max": [4, 4, 4] },
  "defaultSpot": "cafe.door",
  "spots": [
    { "id": "cafe.door", "label": "门口", "room": "cafe", "position": [0, 0, 2] },
    { "id": "cafe.chair", "label": "窗边椅", "room": "cafe", "position": [1, 0, 0], "yaw": 0.5, "pose": "sit", "seatHeight": 0.46 }
  ],
  "rooms": [
    { "id": "cafe", "name": "咖啡馆", "defaultSpot": "cafe.door", "position": [0, 1.5, 0] }
  ],
  "environment": { "dayNight": false, "skyColor": "#ddd7cd", "toneMapping": "neutral", "exposure": 1 },
  "lights": [
    { "type": "point", "color": "#ffc98a", "intensity": 4, "position": [1, 2.2, 0], "distance": 6 }
  ]
}
```

坐标约定为 **Y-up，1 单位 = 1 米，首层地面 Y=0**。角度用弧度。角色在 `yaw=0` 时朝 +Z。

| 字段 | 写法和行为 |
|---|---|
| `id` | 1～32 位小写英数或连字符，以英数开头。正式包的目录名与 ID 相同。 |
| `model` | 简写 `"room.glb"` 或对象。对象的 `file` 必填，使用包内相对路径，扩展名为 `.glb` 或 `.gltf`。 |
| `model.scale`、`yaw` | 先缩放并绕 Y 轴旋转。默认 1 和 0。缩放可用标量或 XYZ 三元组，每项在 (0, 1000]。 |
| `model.centerXZ`、`groundY`、`position` | 使用变换后的包围盒。开启 `centerXZ` 把包围盒的 XZ 中心归零。数字 `groundY` 将包围盒底部对齐到该高度，默认 `null`。最后叠加 XYZ 位置偏移，默认 [0, 0, 0]。 |
| `model.castShadow`、`receiveShadow` | 网格投影、接收阴影，默认均为 `true`。模型有多条动画时循环播放第一条。 |
| `camera`、`bounds` | 相机位置和目标均为 XYZ，FOV 为角度，可指定裁剪面 `near`、`far`。范围约束角色点位，并用于布置光照、雨和镜头。 |
| `spots`、`rooms` | 至少一个有效点位，`defaultSpot` 必须存在。房间的 `defaultSpot` 指向本房间点位。角色锚点用模型最终对齐后的世界坐标。点位可设 `aliases`、`floor`、`pose`（`stand/sit/lie`）和座面高度 `seatHeight`。通用适配器在点位之间直线移动，请把点位布置在可通行的区域。 |
| `environment` | 可设 `dayNight`、`weather: ["clear","rain"]`、`skyColor`、`groundColor`。模型包显式指定 `groundColor` 才会在范围底部添加地台；海边平台一类无模型包仍使用通用地台、长椅和点位标记。 |
| 雾与色调 | 可设 `fogColor`、`fogNear`、`fogFar`（米，0～10000，远大于近）。颜色用六位 `#RRGGBB`。 `toneMapping` 支持 `aces/neutral/agx/none`，默认 ACES。 `exposure` 在 (0, 10]，覆盖时段曝光。 `none` 使用 Three.js 的 NoToneMapping 行为。 |
| 环境光与太阳 | `ambientIntensity`、`sunIntensity` 在 [0, 20]，覆盖默认预设中的半球主环境光和太阳光。 `ambientIntensity: 0` 同时关闭反射环境与反向补光。 |
| `lights` | 最多 16 盏附加灯。 `type` 为 `directional/hemisphere/point/ambient`，默认白色和强度 1，强度范围 [0, 20]。半球光可给 `groundColor`，默认 `#808080`。位置各轴限 ±10000。方向光朝向范围中心。点光衰减 `decay` 默认 2，范围 [0, 4]；`distance` 默认 0，范围 [0, 10000]，0 表示不设截断距离。 |

## 2. 自定义适配器（进阶 · 完整渲染与镜头控制）

当场景需要自己的路径、家具动画、自定义 GLSL 着色器、专属后处理调色、自由仰俯镜头或 3D 天空穹顶时，增加 `adapter.js`，清单中声明 `"render": { "adapter": "adapter.js" }`。导入时勾选信任脚本才会激活它。服务会记录包内脚本文件的 SHA-256，脚本内容更新后需要重新导入并授权。使用包内 `.js` 或 `.mjs`，并审查整个包和入口导入的模块。

每个自定义适配器只需实现下表接口即可完全自主决定空间形态、渲染管线与视觉风格；下面是一个基于通用适配器扩展的最简起步示例：

```js
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mount as mountGeneric } from '/js/scenes/generic-scene-adapter.js';

export function mount(context) {
  const base = mountGeneric(context);
  const geometry = new RoundedBoxGeometry(1, 1, 1, 3, 0.12);
  const material = new THREE.MeshStandardMaterial({ color: '#c67551', roughness: 0.6 });
  const cube = new THREE.Mesh(geometry, material);
  cube.position.y = 0.5;
  cube.castShadow = cube.receiveShadow = true;
  base.group.add(cube);
  return {
    ...base,
    renderPreset: {
      ...base.renderPreset,
      toneMapping: THREE.NeutralToneMapping,
      exposure: 1,
      post: { aoStrength: 0, bloomThreshold: 1.0, bloomStrength: 0.25, vignette: 0 },
    },
    update(frame) {
      base.update(frame);
      cube.rotation.y += frame.dt * 0.4;
    },
    dispose() { base.dispose(); }
  };
}
```

`mount({ manifest, options, onPose, onWalk, onArrive, onSettingChange, onLoadError })` 同步返回适配器。 `manifest` 来自注册表，`options` 包含初始时段、天气、镜头和预览选项。 `onPose(pose, { seat, prop, action, sleeping })` 同步角色。 `onWalk(roomId, label)` 报告动身。 `onArrive({ room, spot, activity, emoji, since }, walked)` 报告到达。 `onSettingChange(key, value)` 刷新控件，`onLoadError(error)` 报告异步加载失败。

| 返回成员 | 职责 |
|---|---|
| `descriptor`、`group`、`renderPreset?` | 清单与能力、场景根节点、场景专属渲染预设（见下表，切场时宿主会自动复位为默认，互不串台）。 `descriptor.lighting` 提供三时段 `keys`、太阳阴影范围（含可选 `sunCastShadow: false` / `shadowBias` / `shadowNormalBias` / `shadowRadius`）、补光位置、雨色与环境反射（支持 `gradient`、`createScene()`、`texture` 或 `createTexture(renderer, pmrem)`）。 |
| `onAttach?({ renderer, scene, camera, controls, post })` / `onDetach?()` | 可选生命周期钩子：挂入宿主后拿到真实的 `renderer` / `scene` / `camera` / `controls` / `post`，可用于实时 `CubeCamera` 倒影、动态 PMREM 反射烘焙、自定义灯光与高级效果；切场时 `onDetach()` 先于 `dispose()` 触发。 |
| `advance({ dt, frame, introTime, introActive, build })` | 以秒推进路线，返回 `{ lighting: { tod, rain, fogColor?, fogDensity?, exposure? }, placement }`。 `tod` 在 0～2 对应白天、黄昏、夜晚；可按时段实时驱动雾色/雾浓/曝光。 `placement` 描述位置、朝向、移动量、楼层与可见性。 |
| `update({ dt, night, camDir, followMode, hovered, selected, motion })` | 更新场景动画与交互效果。 |
| 导航 | `getRooms`、`getSpots`、`getActions`、`getPresence`、`getSettings`、`resolveTarget`、`getSpotAnchor`、`startAt`、`goTo`、`applyTarget`。可按能力实现 `getFollowCameraHint`、`getRoomFocusHint`、`getRoomLabel`、`pick` 等。 |
| `dispose()` | 切场时移除节点并释放几何、材质、纹理、动画与自建 PMREM 等资源。异步加载在切场后完成时也要释放对象。每个实例负责自己的资源。 |

### `renderPreset` 与镜头配置一览（全部可选，缺省使用壳默认配置）

| 字段 | 作用与取值示例 |
|---|---|
| `renderPreset.post` | 按场景风格定制或关闭壳级后处理：<br>• `enabled`（默认 `true`）：设为 `false` 绕过后处理直出原生 WebGL 渲染<br>• `aoStrength`（默认 `0.40`，设为 `0` 自动跳过 SSAO 通道）、`aoRadius`（`0.46`）、`aoBias`（`0.022`）<br>• `aoTintDay` / `aoTintNight`（线性 `[r,g,b]` 或 `#RRGGBB`，自定义日夜环境遮蔽色温）<br>• `bloomThreshold`（`1.25`）、`bloomNightShift`（`0.09`）、`bloomStrength`（`0.14`，设为 `0` 跳过 Bloom）、`bloomNightBoost`（`0.12`）<br>• `vignette`（`0.10`，`0` 取消暗角）、`saturation`（`1.0`）、`contrast`（`1.0`） |
| `renderPreset.background` | 设 `scene.background`（`#RRGGBB`、`THREE.Color` 或 `THREE.Texture`），非空时自动隐藏壳底 CSS 渐变 `#sky` **并自动退让宿主的世界背景映射** |
| `renderPreset.hideCssSky` / `hideStars` | `true` 时隐藏壳底 CSS `#sky` / `#stars` **并自动退让宿主的世界背景映射**，方便场景自建 360° 3D 天空盒、GLSL 极光云海、水下穹顶或全封闭室内 |
| `renderPreset.fog` | 支持线性雾 `{ color, near, far }` 或指数雾 `{ type: 'exp2', color, density }` |
| `descriptor.camera.controls`（或 `renderPreset.controls`） | 覆盖 `OrbitControls` 边界，切场自动复位：`minDistance`（默认 `2.4`，室内近景可下探至 `0.5`）、`maxDistance`（默认 `76`，大场景可扩至 `200+`）、`minPolarAngle`（默认 `0.16`）、`maxPolarAngle`（默认 `1.40`，平视/仰视星空或天花板可设为 `1.75`～`2.2`）、`enablePan`、`rotateSpeed`、`zoomSpeed` |

Three.js 会把十六进制颜色转换到线性工作空间。程序纹理中用作颜色的纹理标记为 `THREE.SRGBColorSpace`，法线、粗糙度等数据纹理使用默认空间。灯用 r187 原生单位。自定义 `ShaderMaterial` 若参与调色，应使用 `tonemapping_fragment` 和 `colorspace_fragment`，并在开启、关闭后处理时都验收。

## 3. 本机预览与导入

在控制台「场景与导入」选择 ZIP 或场景文件夹，检查预览中的场景 ID、点位数、封面与脚本清单。安装后打开 3D 页面，检查模型、落脚点和镜头。修改模型或脚本后，以同一 ID 重新导入并确认覆盖。

发布时把 `scene.json` 与模型、贴图、可选封面和脚本打成 ZIP，去掉本地信任表。导入器支持根目录场景或三层以内的包目录，最大 ZIP 40 MiB、单文件 16 MiB、展开总量 128 MiB、512 个文件。在 Cortico 设置的「雨的世界（Rain's World） → 场景与导入 → + 导入」选 ZIP 或文件夹，核对列表与封面后确认。正式场景可以通过页面下拉框或 `house_go({ scene: "little-cafe", to: "cafe.chair" })` 切换。

## 3D 世界地图接入（可选 `worldMap` 字段）

所有已导入场景按**当前大世界主题独立裁决落位**（参见 [WORLD-PACK-SDK.md](WORLD-PACK-SDK.md)）：绑定到当前世界（通过 `worldMap.plot`、世界包 `preferredById`）的场景包会按规则自动放进对应地块，其余属于别的世界或未绑定的通用场景包自动进入「待放置场景库」供用户在世界编辑台自由摆放，**不会跨世界串场**，且自动等比适配地块红线（即便 `40m+` 超大地基场景也不会溢出道牙）与静态合批。若想预先指定片区、地块、朝向或排除超大外景，可在 `scene.json` 顶层增加可选 `worldMap` 对象（全部字段可选，且用户在页面点击任意建筑后的「摆放微调」面板里可随时可视化覆盖，覆盖按主题独立存于 `world-layout.json`）：

```json
"worldMap": {
  "zone": "town",
  "size": "M",
  "plot": { "meridian": "M_NW3", "cedar-isle": "C01" },
  "rotateDeg": 90,
  "scale": 1.0,
  "hideLargeGround": true,
  "hideNames": ["FarMountain", "OuterSea"]
}
```

- `zone`：首选片区（如内置世界的 `residential | lakeside | town | coast | forest` 或目标世界 `world.json` 声明的片区 ID）；未写时自动按 `id` / 名称语义与确定性哈希落位。
- `size`：可选体量档位（`"S"` `8m` / `"M"` `12m` / `"L"` `16m+`）；若用户在世界编辑台新建或鼠标圈出了对应尺寸的预留位，导入后将优先自动匹配该尺寸空位，并按该地块真实 `width × depth` 舒展缩放。
- `shape`（完全可选，`"rect" | "circle" | "rounded" | "oct"`，默认 `"rect"`）：仅表达场景包自身的几何基底偏好（例如圆形灯塔、球形花房可声明 `"circle"`），与任何具体世界地图零耦合；即便落入不同形状的地块，引擎也会自动按内接安全包络盒拟合缩放，并匹配对应几何台基与悬停光环。
- `plot`：首选地块编号；**推荐始终使用按世界 ID 映射的对象格式** `{ "<world-id>": "<plot-id>" }`（例如 `{ "meridian": "M_NW3", "cedar-isle": "C01" }`，面向新导入世界包也同样适用，无论先导世界还是先导场景都能准确对号入座）。裸字符串（如 `"M_NW3"`）仅为兼容历史旧包保留，新包请勿使用以免跨世界地块编号同名冲突时被防串场逻辑拦截。
- `rotateDeg`：相对地块临街默认朝向的额外旋转角度（`0`–`360` 连续支持，用于修正不同场景包正门朝向差异）。
- `scale`：地块内微调比例（`0.55`–`1.60`）。
- `hideLargeGround` / `hideNames`：大地图默认自动过滤天空盒与外围超大平坦地皮（若场景本身仅为平地则自动保留），也可用 `hideNames` 按网格名子串隐藏自定义远山/外景环；制作建筑包时尽量不要把远景地皮与建筑主体焊成同一个大 Mesh。
- `plinth`（完全可选，`"auto" | "flush" | "none"`，默认 `"auto"`）：大世界地块台基由各地块/片区自行决定（如坡地/主岛用石砌挡土台基、平坦赛博广场自动用齐平暗色贴合底座），场景包无需为适配某片区而硬包地皮；仅极少数自带不规则地形的特殊包才需要显式填 `"flush"` 或 `"none"`。
- `exteriorModel`（完全可选）：若场景包室内极其庞大（例如数十万面超复杂多楼层建筑），可在 `worldMap.exteriorModel` 指定一个包内轻量外观壳路径（如 `"exterior.glb"`），大地图会优先直载该外壳而不需先初始化整套室内；不写时宿主已自动烘焙微缩外壳、降采样微缩贴图、立刻释放室内内存并缓存复用，绝大多数场景包无需填写。
- `worldBackdrop`（可放顶层或 `worldMap.worldBackdrop`）：宿主默认在独立微缩盒场景外圈自动映射当前世界地图的 360° 实景远景与片区羽化基底（用户可在「视图 → 世界背景 / 背景虚化」随时开关或调节）。若场景包自带专属背景（声明 `renderPreset.background`、`renderPreset.hideCssSky: true`、`environment.skyColor` 或显式写 `worldBackdrop: false`），宿主会自动让位、绝不干扰；造包 Agent 无需感知或耦合任何世界地图。
- **世界编辑与街景素材**：在 3D 地图中可新建地块、摆放场景与街景摆件，再保存世界布局。布局按世界 ID 保存，场景包内无需携带用户的摆放记录。
- **可选零耦合渡轮/航行载具声明（`worldMap.vessel`）**：面向水上泊位或跨海渡轮位（例如暮雨星湾 `SE4`）的船只场景包，可在 `scene.json` 的 `worldMap` 字段中可选声明纯数据元信息：
  ```json
  "worldMap": {
    "zone": "se_harbor",
    "plot": "SE4",
    "shape": "rounded",
    "plinth": "none",
    "vessel": {
      "deckAnchor": [0.0, 2.05, 0.0],
      "bowYawOffset": 0
    }
  }
  ```
  - 提示：`worldMap.plinth` 标准可选值为 `"auto" | "flush" | "none"`（类似 `se_harbor_ship` 的泊位样式预设由世界地图主题在地块自身 `plinthStyle` 上声明）。
  - 船头默认沿场景包局部 **`-X`** 轴、左舷登船口沿 **`+Z`** 轴（若船体朝向不同，可用 `bowYawOffset` 弧度微调）；`deckAnchor` 为船体局部坐标系中伙伴乘船观海的甲板立点（单位：米）。
  - 场景包本身无需感知任何地图航道或码头坐标；放在支持跨海渡轮的地图主题泊位上时，地图会自动通过 `mini-loader.js` 通用位姿接口 `setLiveTransform` 驱动它往返航行与接送伙伴；卸载或移走该场景包时，地图自动无缝回退原生占位船，实现 100% 零耦合。

## 4. 场景感官卡片与世界导览元数据（全部可选、纯数据驱动）

后端插件不针对任何具体场景 ID 或世界地图写死描述；场景包可在 `scene.json` 中提供以下**纯数据、全可选**字段，供伙伴在环顾、查探或走动时收到真实贴合的现场感（不写时后端自动按房间、楼层、姿势与天气自然兜底）：

```json
{
  "about": "三层旧木结构书店与手冲咖啡馆，临街一侧挂着深绿条纹雨棚。",
  "sensory": {
    "day": "临街木格窗透进自然天光，木书架和吧台铜器带着温润光泽。",
    "dusk": "傍晚暖色光落在旧书页与原木桌面上，街角路灯次第亮起。",
    "night": "店内落地灯和吊灯点亮暖黄光晕，玻璃橱窗映出街角夜色。",
    "rain": "细雨打在深绿雨棚和橱窗玻璃上，街面石板泛起湿润微光。"
  },
  "capabilities": {
    "dayNight": true,
    "weather": ["clear", "rain"],
    "bedPose": false,
    "lightsAmbient": true,
    "studyNote": true
  },
  "spots": [
    {
      "id": "cafe.window",
      "label": "一层咖啡座·临街橱窗位",
      "sense": "靠近整面临街玻璃橱窗，木台边摆着一只瓷杯，抬头能看见窗外街景。"
    }
  ]
}
```

- `about`：1 句客观建筑/环境总述（建议 ≤120 字，校验硬上限 240 字），会在环顾目录、查探（`peek`）以及首次切换抵达新场景的当场回执中呈现，**不进入固定系统前缀**。
- `sensory`：可选对象（`day` / `dusk` / `night` / `rain` 字符串，建议每条 ≤120 字，校验硬上限 240 字），描述不同时段或下雨时的客观光影与声响实感。
- `spots[].sense`：可选字符串（建议 ≤120 字，校验硬上限 240 字），描述该点位触手可及的器物、视野或声响。
- `capabilities.studyNote`：可选布尔值，声明是否支持书桌读写留痕（未显式写时，后端对具备书桌/阅读案类点位的场景也会自动支持留痕）。
- **文案边界**：全部字段只陈述客观存在的空间、光线、声响与器物，不列活动选项、不引导或安排角色做什么。
- **大世界声明与导览元数据（`world.json` / `world-meta.json`）**：每张大世界以声明式 `world.json` 定义地形、片区 `regions` / `districts`、地块 `plots`、路网与跨海 `transits`（完整契约见 [WORLD-PACK-SDK.md](WORLD-PACK-SDK.md)，旧版内置主题仍兼容 `world-meta.json`），与共享布局 `world-layout.json` 配合，让前后端零代码耦合地加载世界地图、计算片区分组目录与跨海/跨区路途实感。


## 第一人称游览与 Coopanion 原生控制台

- 首层放一个 ID 含 `door` 或 `entry` 的站立点。地面和楼梯保留实心碰撞，入口门洞至少净宽 1.1 m、净高 2.2 m。游客眼高 1.58 m、头高 1.74 m，地形自动迈步高度 0.48 m。楼梯建议踢面 0.16–0.22 m、踏面 ≥ 0.28 m。
- 自定义适配器在 `roof: 'full'` 时保留楼层与伙伴。在 Coopanion 的 `WINDOW_CSP` 下，可以用 `scene-sdk` 或 `/js/scenes/generic-scene-adapter.js` 复用通用适配器。其余模块路径限于 `three`、许可的 addons 与包内相对 ESM。动态导入使用字面量。避免远程模块和 fetch、字符串执行及自建 blob Worker。
- 查看创作者工具包根目录的 `FIRST-PERSON-GUIDE.md`，并运行 `node tools/pack-check.mjs <dir> --strict --pack <out.zip>`。[第一人称指南](../creator-kit/FIRST-PERSON-GUIDE.md) · [校验工具](../creator-kit/tools/pack-check.mjs)

## 兼容性

v0.4 使用 schemaVersion 1 和 Three.js r187。已发布的清单字段和适配器表中的接口是这一版的兼容契约。自定义适配器应只依赖表中接口和本地 vendor 模块，并在升级版本前通过控制台导入验证。
