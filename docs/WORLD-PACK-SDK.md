# 雨的世界（Rain's World） · 世界包 SDK

世界包定义一张可切换的 3D 大世界地图，包括地面、片区、可摆放地块和步行路网。建筑、室内、房间与落脚点由 [场景包 SDK](SCENE-PACK-SDK.md) 定义。

## 1. 目录与最小示例

```text
cedar-isle/
├── world.json
├── cover.png             # 可选，也可用 preview.png 作为自动封面
└── terrain/
    ├── island.gltf       # 可选，可换成单文件 island.glb
    ├── island.bin
    └── albedo.webp
```

把以下清单保存为 `world.json` 即可预览一座带两个地块的小岛。添加模型或封面后再在清单引用文件。

```json
{
  "schemaVersion": 1,
  "id": "cedar-isle",
  "name": { "zh": "雪松岛", "en": "Cedar Isle" },
  "order": 40,
  "icon": "🌲",
  "ground": { "landY": 0, "slabHalf": 32, "defaultZone": "harbor" },
  "districts": {
    "harbor": { "name": "雪松港", "en": "Cedar Harbor", "color": "#789b86", "backdropKind": "park" }
  },
  "plots": [
    { "id": "C01", "zone": "harbor", "x": -8, "z": 0, "padY": 0, "padR": 4, "roadNode": "west" },
    { "id": "C02", "zone": "harbor", "x": 8, "z": 0, "padY": 0, "padR": 4, "roadNode": "east" }
  ],
  "walkNodes": { "west": { "x": -8, "y": 0, "z": 6 }, "east": { "x": 8, "y": 0, "z": 6 } },
  "walkEdges": [["west", "east"]]
}
```

## 2. 清单字段

带「必填」的字段必须有效。其余可省略，地图外壳会使用缺省值。支持本地化的字段接受字符串或 `{ "zh": "…", "en": "…" }`。

| 字段 | 类型与用途 |
| --- | --- |
| `schemaVersion` | 必填，整数 `1`。 |
| `id` | 必填，1–32 个 ASCII 字母、数字、下划线或连字符，以字母或数字开头。建议使用小写。安装目录使用此 ID，比较重名时忽略大小写。 |
| `name`、`displayName` | 本地化名称。缺省名称为 ID，有 `displayName` 时控制台优先采用。 |
| `order`、`icon`、`tier`、`about` | 数值排序（缺省 100，升序）、图标文字、层级文字、世界介绍。 |
| `buttonLabel`、`buttonTitle`、`optionLabel` | 本地化的地图按钮文字、提示和设置下拉选项文字。 |
| `cover` | 包内相对图片路径，支持 PNG、JPG、JPEG、WebP、GIF、AVIF，必须小于 1 MiB。省略时依次探测根目录的 `cover`、`preview`（PNG、JPG、JPEG、WebP）。 |
| `model` | 可选对象。提供时可指定 `file`（包内 GLB/GLTF）、`scale`（正数或三轴数组，每项 ≤ 1000）、`yaw`（绕 Y 轴的弧度）、`centerXZ`（布尔值）、`groundY`（对齐模型底部的高度）、`position`（最终 XYZ 偏移）。 |
| `render` | 可选对象，仅允许 `adapter` 一个键。适配器路径相对世界包根目录，指向一个 `.js` 或 `.mjs` ESM。省略 `render` 或留下空的 `adapter` 时，包内只能包含数据资源。 |
| `ground` | 地面 `landY`、水线 `waterY`、底板半径 `slabHalf`、移动限制 `clampLimit`、安全位置 `safeCharPos`，以及缺省片区 `defaultZone`、`defaultDistrictKey`。`floating` 可用 `slabMargin` 与 `waterCircles: [{x,z,r}]` 标记浮游判定。 |
| `camera` | 初始 `position`、`target`、`fov`、`near`、`far`，跟随偏移 `followOffset`。`controls` 可设 `minDistance/maxDistance/minPolarAngle/maxPolarAngle/enablePan`，`roomFocus` 可设 `distance/minElevation/targetYOffset`。 |
| `districts` | 必填，至少一个片区的对象。键是片区 ID，值需有 `name`，可加 `en`、`color`、`icon`、`backdropKind`（`street`、`park`、`water`）。 |
| `regions` | 片区之上的地理分组数组，每项含 `id`、本地化 `name`、`about`、`landGroup`、片区 ID 数组 `zones` 和地块 ID 数组 `plots`。 |
| `plots` | 必填，至少一个地块。每项需有唯一 `id`、已有 `zone`、`x`、`z`、`padY` 和正数 `padR`。可加 `roadNode` 或 `road: [x,z]`，以及 `doorPos`、`faceYaw` 或 `faceYawDeg`、`width`、`depth`、`maxHeight`、`shape`、`plinthStyle`、`emptyStyle`、`label`、`isFerryBerth`。 |
| `walkNodes`、`walkEdges` | 必填。路点是以 ID 为键的 `{x,y,z}` 对象，至少一个。边数组可为空，每条用 `[from,to]` 或 `{from,to,kind,arch}`，端点必须存在。桥面 `arch` 可用 `{a:[x,z],b:[x,z],baseY,rise,steps}` 配置抬升。 |
| `overflow` | 满位后扩展地块。可设 `prefix`、`startIndex`、`zone`、`padY`、`padR` 与左右道路节点。默认沿两侧排布（`xLeft/xRight/zStart/zStep`），设 `layout: "arc"` 可使用 `angleStart/angleStep/perRing/radiusStart/radiusStep/zOffset`。 |
| `door`、`routing` | 门口定位 `radiusOffset/yOffset/maxDistRatio/fallbackNode`，以及路段插值 `walkSpacing/stairSpacing/stairDyThreshold/southZThreshold/southSpacing`。 |
| `zoneKeywords`、`zoneOrder` | 片区关键词数组（每项 `{zone,keywords:[…]}`），以及默认片区顺序。关键词按文字匹配。 |
| `preferredById`、`priorityOrder` | 场景 ID 到推荐地块 ID 的映射，以及优先处理的场景 ID 顺序。 |
| `transits` | 跨区通行说明数组。每项含 `between:[a,b]`、`mode`（`walk/bridge/ferry/ropeway`），可加 `docks`、`vesselPlot`、`defaultVesselName`。 |
| `outdoorSpots` | 导览中的户外地点数组，包含 `id`、`label`，可加 `region` 和客观的感官描述 `sense`。 |
| `spots`、`defaultSpot`、`sensory` | 可选，供“一屋+一院”一体式可居住世界使用。定义 `spots` 后即可允许 `plots: []`，伙伴可直接走动、坐/躺/睡觉、触发 `house_go` 与第一人称游览；每项含 `id`、`label`、`position: [x,y,z]`，可选 `yaw`、`pose`（`stand/sit/lie`）、`seatHeight`、`room`、`floor`、`aliases`、`sense`。`sensory` 可写 `day`/`dusk`/`night`/`rain` 感官文字。 |
| `ferry` | 可选的双向渡轮。需提供 `berthPlotId`、`islandLandGroup`、`seMinX`、`seMinZ`、`defaultDeckAnchor: [x,y,z]`、两条 XZ 航线 `seToMainCruise/mainToSeCruise`（各 2–64 点），以及 `docks.main` 和 `docks.se`。两岸对象需有 `walkNode`、`gangplank: [x,y,z]`、`faceHarborYaw`、`berth: {x,y,z,yaw}`，可加 `label`。 |
| `defaultFallbackZoneKind`、`backdropStyle` | 可选的默认片区背景类别（`street/park/water`）与背景风格。 |

## 3. 坐标与资源

- 渲染采用 Three.js r187，Y 轴向上，X/Z 是地面坐标，1 单位按 1 米制作。地块、路点与模型落在同一坐标系。地块与模型位置的 X/Z 绝对值最多 10000，Y 和 `groundY` 绝对值最多 1000。
- 先设置模型的缩放和 Y 轴旋转，再按变换后的包围盒居中 X/Z 或把底部对齐到 `groundY`。最后应用 `position`。例如 `{"file":"terrain/island.glb","scale":2,"yaw":1.57,"centerXZ":true,"groundY":0,"position":[5,0,0]}` 会把对齐后的模型整体向 X 正方向平移 5 米。编辑地块的 `padY` 与路点的 `y`，使它们和模型表面一致。
- `model.file` 和 `cover` 相对包根目录。路径使用 `/` 和 ASCII 字母、数字、点、下划线或连字符，可带一个前导 `./`。模型路径必须以 `.glb` 或 `.gltf` 结尾。
- `.gltf` 的 `buffers[].uri` 与 `images[].uri` 相对模型目录，可使用 `data:` 内嵌资源或包内文件。绝对路径、外部 URL、父目录跳转、编码后的斜杠和反斜杠均会被拒绝。推荐在建模工具中导出自包含 GLB，或把贴图与 `.bin` 一起打包。

## 4. 场景落位与跨世界隔离

场景包通过自己的 `worldMap.plot` 指向地块，或用 `worldMap.zone` 表达偏好的片区。两者都支持以世界 ID 为键的对象。例如 `"worldMap": { "plot": { "cedar-isle": "C01" }, "zone": { "cedar-isle": "harbor" } }`。跨世界使用相同地块 ID 时，应始终显式写出世界 ID，以免产生歧义。

未指向当前世界的场景不会自动串入当前地图。可在 3D 编辑台手动把合适的场景摆到当前世界并保存。每个世界有独立排版和角色落点。导出的世界 ZIP 包含地图清单和随包资源，角色位置、用户布局与独立场景包由各自的数据文件保存。

## 5. 校验、导入和导出

将 `world.json` 和随包资源压成 ZIP。清单可位于 ZIP 根目录，也可以置于一个以世界 ID 命名的文件夹内。一个 ZIP 可包含多个独立世界。控制台在前三层目录内查找清单。

1. 打开 Cortico「世界地图与导入」，选择「本地导入世界包」，或把 ZIP / 文件夹拖入抽屉。预览会显示片区、地块、路点与重名提示。覆盖可管理的同名包时需要明确勾选，内置的 `meridian` 禁止覆盖。含脚本的包会列出每份脚本，安装前需要逐包确认信任。
2. 选择「查看 3D 地图」，核对地图高度、贴图和路网。未安装场景时可直接切换到户外。安装了场景后，先在地图上摆放并保存场景，再用「让角色来这里」验证落点。「设为默认」会写入新玩家的初始世界设置。
3. 用「导出 .zip」下载可再导入的自定义世界包。ZIP 保留包内脚本和资源，信任记录留在原安装。导入到其他安装时需要重新授权。「卸载」只适用于当前管理目录中的用户世界，会一并清理脚本信任。如果角色在被卸载的世界，系统会回到有效的默认世界，保留被卸载世界的原落点。

ZIP 上限为 40 MiB，展开总量最多 128 MiB，单文件最多 16 MiB，最多 512 个文件（地块最多 512 个、路点最多 1024 个、路边最多 2048 条）。直接提交文件夹时，文件总量最多 40 MiB。包内允许的后缀为 `.json .glb .gltf .bin .png .jpg .jpeg .webp .gif .avif .ktx2 .svg .md .txt .js .mjs`，其中模型外部贴图需使用 `PNG / JPEG / WebP / GIF / AVIF / SVG`（声明式世界外壳未启用 KTX2/`KHR_texture_basisu` 解码器）。禁止 `.cjs`、`.html`、`.htm`、符号链接、隐藏文件或目录、越界路径和重复文件路径。SVG 按静态资源隔离，Markdown 和文本仅随包分发。

## 6. 自定义 ESM 渲染器

在 `world.json` 写入 `"render": { "adapter": "render/adapter.mjs" }`，再添加 `render/adapter.mjs`。入口路径使用 `/`，目录名可用 ASCII 字母、数字、下划线和连字符，文件名还可用点分隔名称。入口可以相对导入包内其他 `.js` 或 `.mjs`。应用提供 `three`、`three/addons/`（Three.js r187）和 `world-sdk` 三个导入映射。

入口同步导出 `mountWorldMap(params)` 或默认挂载函数，返回地图适配器。宿主传入清单、场景目录、渲染选项与回调。可以基于 `mountDeclarativeWorldMap(params)` 添加渲染效果（声明式底盘现已根据 `ground.slabHalf` 自动计算阴影包围盒并默认开启太阳阴影，实心 GLB 网格默认开启 `castShadow`/`receiveShadow`，可在 `model` 中设 `castShadow: false` 或 `receiveShadow: false` 关闭；也可传入 `{ ...params, lighting }` 覆盖宿主默认昼夜灯光），也可以用 `createWorldMapShell` 配合自己的光照和渲染钩子。可选的 `isFloating(plot)` 用于场景的水上判定。

```js
import { Mesh, MeshStandardMaterial, SphereGeometry } from 'three';
import { disposeObject3D, mountDeclarativeWorldMap } from 'world-sdk';

export function mountWorldMap(params) {
  const map = mountDeclarativeWorldMap(params);
  const lightMarker = new Mesh(
    new SphereGeometry(0.8),
    new MeshStandardMaterial({ color: '#ffde80', emissive: '#c78122' }),
  );
  lightMarker.position.set(0, params.manifest.ground.landY + 2, 0);
  map.group.add(lightMarker);
  return {
    ...map,
    update(frame) {
      map.update?.(frame);
      lightMarker.rotation.y += (frame?.dt || 0) * 0.6;
    },
    dispose() {
      disposeObject3D(lightMarker);
      map.dispose?.();
    },
  };
}
```

- **生命周期参数与防白屏要点**：`update(frame)` 与 `advance(frame)` 收到的均是帧状态对象 `frame`（本帧间隔秒数为 `frame.dt`），而非裸数字 `dt`。若只是在 `mountDeclarativeWorldMap(params)` 上叠加雨水、水面涟漪、摇曳树叶或灯效，**只覆写 `update(frame)` 即可，请勿覆写 `advance`**；若确需覆写 `advance(frame)` 动态控制时段雾效或角色轨迹，**必须 `return` 带有 `{ lighting, placement }` 的完整对象**（例如 `const motion = map.advance(frame); ...; return motion;`），漏写 `return` 会使每帧读取不到返回对象而导致画面异常。
- **宿主光照与 WebGL 性能参考**：`mountDeclarativeWorldMap(params)` 默认会挂载宿主太阳光、半球天光与地面补光；若脚本自行添加 `HemisphereLight` / `AmbientLight` / `DirectionalLight`，两者会叠加生效。需要独立掌控全局光时，可传入扁平简写 `{ ...params, lighting: { sunI: 0, hemiI: 0, bounceI: 0, sunCastShadow: false } }`（会按默认三时段表补全其余字段，也可传入自定义 `{ keys: [dayKey, duskKey, nightKey], rainTint: [topHex, botHex], bouncePosition: [x, y, z], sunCastShadow }`，其中每个关键帧含 `sunC`/`sunI`/`sunP`/`sky`/`ground`/`hemiI`/`bounceC`/`bounceI`/`night`/`top`/`bot`）。在 WebGL 渲染开销方面，未合批的独立网格原语和材质会增加绘制调用，未节流的平面 `Reflector` 每帧会额外完整重渲一次场景（需要省帧率时可包裹 `onBeforeRender` 缓存静止帧或降频），动态 `PointLight` 会增加逐像素着色负载（装饰灯也可视需要用自发光或烘焙贴图分担）；具体取舍按作品风格与实测帧率自主决定。
- **可选的沙盒剖视接口（一体化居住世界）**：使用 `createWorldMapShell({ ...params, hooks })` 时，`hooks({ group, overflowLayer, miniManager, manifest, syncSetting })` 返回对象可声明 `capabilities: { views, walls, roof }`（每项填 `true` 或允许值数组，如 `views: ['stack', 'f1']`、`walls: ['cutaway', 'full']`、`roof: ['open', 'full']`）并实现对应 `setView` / `setWalls` / `setRoof`、`onAttach(ctx)` / `onDetach()`。声明至少两项能力后，沙盒右侧「画面」面板会自动显示对应按钮及「整栋外观 / 室内剖视」快捷切换；若包内还绑定了自定义热键，可调用 `syncSetting('view' | 'walls' | 'roof', value)` 同步面板高亮。宿主在第一人称模式下可通过 `ctx.isFirstPerson` 判断并会自动强制调用 `'stack'` / `'full'` / `'full'` 还原完整建筑外观；未声明这些能力的世界包保持隐藏，互不影响。

`world-sdk` 还提供场景与摆件管理、布局编辑、路由和渡轮、清单查询、太阳角度、可行走地形、资源释放及 DRACO 解码器路径。可从 [world-sdk.js](../web/js/world-map/world-sdk.js) 查看完整导出。

安装时授权的脚本在网页同源环境中执行，请确认来源。安装根目录的 `.trusted-worlds.json` 保存入口及每份脚本的 SHA-256。运行时要求文件路径集合与指纹逐一匹配。添加、删除或修改任一脚本都会使整包脚本失去授权，地图回退到声明式渲染。`world.json` 中的 `render.trusted` 会被拒绝。用纯数据包覆盖或卸载会清理原授权。

热安装会更新适配器入口的版本参数。浏览器会按 URL 缓存已加载的 ESM 子模块。替换了使用固定相对路径导入的子模块时，重新加载已打开的地图页或随新版本调整子模块路径即可读取新版本。

## 第一人称路网与 Coopanion 原生控制台

- 至少提供一条 XZ 长度非零的步行边。将 `safeCharPos`、广场、临街 `roadNode` 和地块入口连起来，让模型路面与路点 Y 一致。路网回退半径 0.58 m、步高 0.30 m，地形碰撞要求地面法线 Y > 0.52。门口按 E 的触发距离为 0.95 m。
- 将 `doorPos` 设在可到达处，并让 `faceYawDeg` 朝向道路。检查地板与桥面高于水面至少 0.05 m，使用实心材质并避开碰撞过滤名称。
- Coopanion 的 `WINDOW_CSP` 允许世界适配器用 `world-sdk`、`three`、许可的 addons 与包内相对 ESM。配套场景可用 `scene-sdk` 或 `/js/scenes/generic-scene-adapter.js`。脚本由安装者授权。
- 查看创作者工具包根目录的 `FIRST-PERSON-GUIDE.md`，并运行 `node tools/pack-check.mjs <dir> --pack <out.zip>`。[第一人称指南](../creator-kit/FIRST-PERSON-GUIDE.md) · [校验工具](../creator-kit/tools/pack-check.mjs)

## 兼容性

公开契约包括 `schemaVersion: 1`、Three.js r187 的坐标约定和 `world-sdk` 的上述导出。发布前可重导出 ZIP 并预览，在主地图和第一人称游览中检查地图、地块及路网。
