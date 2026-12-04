# First-Person Guide · 第一人称制作指南

Y 轴向上，1 单位 = 1 米。清单点位、门口、地块与路点的 Y 取脚底高度。请在模型变换生效后检查尺寸。

## Physics constants · 碰撞尺寸

| 常量 | 运行时数值 |
| --- | --- |
| `EYE_HEIGHT` | 1.58 m |
| `HEAD_HEIGHT` | 1.74 m |
| `RADIUS` | 0.19 m，肩部扫掠横向偏移为 0 和 ±0.17 m |
| 地形 `STEP_HEIGHT` | 0.48 m |
| `SNAP_DOWN` | 0.20 m |
| `JUMP_SPEED` | 4.35 m/s |
| `GRAVITY` | 11 m/s²，自由跳跃理论顶点约 0.86 m |
| `MAX_FALL` | 5.5 m |
| `VOID_Y` | −4 m |
| `DOOR_REACH` | 0.95 m |

这些数值来自 `web/js/visit/main.js`、`terrain-walk.js`、`physics.js` 和 `route.js`。路网回退判定另有 `ROAD_RADIUS = 0.58 m` 与 `STEP_HEIGHT = 0.30 m`。

## Architectural minimums · 建筑净空

| 部位 | 制作下限 | 推荐 |
| --- | --- | --- |
| 门洞净宽 | ≥ 1.10 m | 1.40–1.80 m |
| 门洞净高 | ≥ 2.20 m | 2.35–2.60 m |
| 地板至天花净高 | ≥ 2.40 m | 层高 2.80–3.20 m |
| 走廊与步道净宽 | ≥ 1.20 m | ≥ 1.50 m |
| 楼梯 | 踏面 ≥ 0.28 m，全程净高 ≥ 2.25 m，平顺爬楼时踢面始终 ≤ 0.30 m | 踢面 0.16–0.22 m |
| 坡道 | 地表 `normal.y > 0.52`，约 58.7° 的几何坡度上限 | ≤ 25° |

门洞内和门槛两侧留空。打开门扇并确保开门后留有净宽，或省略门扇。楼梯全程检查横梁、楼板边沿和转角栏杆。

## Entry contract · 场景入口

`loadPackVisit()` 在 `pack-visit.js` 按以下顺序找点：先找首层入口 ID（`/door|entry|entrance|porch|portico|门口|入口/i`），其次首层 `stand` 或未写 pose 的点，再试 `defaultSpot` 和其它有效点位。未写 floor 时按首层处理。匹配针对 ID，`label: "门口"` 可作为玩家看到的文字。

封闭建筑建议至少放一个带 `floor: 1` 且 ID 含 `door`/`entry` 关键词的站立点（如露天凉亭、屋顶、庭院等无门框空间，则会自然回退使用任意首层站立点或 `defaultSpot`）。首层地面距墙和家具建议留出 ≥ 0.6 m 裕度；运行时会先试点位原点，再按 0.45、0.90 和 1.40 m 半径检查八个方向。出生点需要实心地面（`normal.y > 0.52`）、1.74 m 头部空间，以及至少一个方向能贴地前进 ≥ 0.24 m。自定义剖面屋在 `roof: 'full'` 下保留上层和伙伴。

## Ground, walls and decoration · 碰撞分类

`terrain-walk.js` 对网格和材质名称应用这两个正则。

```js
const EFFECT = /(?:ocean|seabed|underwater|skydome|skybox|(?:^|_)sky(?:_|$)|cloud|waterfall|watercascade|onsenwater|oasiswater|oasiscanal|(?:^|_)water(?:_|$)|^fx|holo|hover|pickvol|^fog|(?:lantern|window|ember|warm|warmcore|botanical)glow)/i;
const DECORATION = /(?:foliage|bougainvillea|palmfrond|conservatoryglass|gearcaseglass|glasscurtain|glassarchwindow|windowglass|aegeansail|bazaar(?:crimson|saffron)|banner|lampwarm|cablecar|(?:^|[_. -])(?:leaf|leaves|vine|vines|canopy|glass|awning|flag|cloth|sail|lamp|lantern|rope|cable|chain|bench)\d*(?:$|[_. -]))/i;
```

- 支撑面材质须开启 `visible` 与 `colorWrite`，`opacity > 0.1`。透明材质的有效不透明度（`userData.baseOpacity ?? userData.baseOp ?? opacity`）必须 ≥ 0.7。正数 `alphaTest`、ShaderMaterial、以及标记 `mesh.userData.visitorNonSolid = true` 的网格会被排除。
- 地板、桥、码头、坡道和梯级都用实心材质与安全名字，例如 `oak_floor`、`deck`、`walkway_slab`。名称中的独立词 `glass`、`water`、`bench`、`canopy` 会把支撑面排除。诸如 `windowglass`、`lantern_post_1`、`fx_mist` 和 `warmglow` 适合不参与碰撞的装饰。
- 普通窗可用 `windowglass` 或低于 0.7 的透明材质。玻璃桥可加名为 `walkway_slab` 的实心支撑面和石护沿，上下错开避免重叠。关闭颜色写入或全透明的碰撞代理会被忽略。
- 台基盖面、地板、露台与地毯有投影重叠时，垂直错开 ≥ 0.02 m。用朝外的正面绕序（`FrontSide`），给墙体 ≥ 0.12 m 厚度。检查坡面、台阶和墙板法线。

## World routes · 世界路网

- `walkEdges` 至少一条有非零 XZ 长度的步行边。`hasWalkRoutes()` 接受双元素数组及 `walk`、`bridge`、`stair`、`stairs`。把广场、街道与地块入口连成网。路点 Y 跟随实际路面，包括拱桥和台阶。路网回退半径 0.58 m 和步高 0.30 m 来自 `route.js`。
- 每个地块的 `roadNode` 放在门外临街一侧，离地块中心约 `padR + 1.0–2.5 m`。在街道与 `doorPos` 之间保持可通行净宽，避开喷泉、柱子和建筑基座。
- `ground.safeCharPos` 放在坡面法线 Y > 0.52、无障碍的地面。让桥面与地板高于 `ground.waterY + 0.05 m`。
- `doorPos` 是世界空间门口。对照场景首层室内点位（`scene.json` 的 `spots`，即 indoor spots），按本地 +Z 朝前的约定布置建筑，再用 `faceYawDeg` 让门朝向街道。游客走到门口 0.95 m 内按 E 进屋。
- 打包前跑 `node tools/pack-check.mjs <dir> --pack <out.zip>`。修完所有 `ERROR` 即可打包；`WARN` 属于可选建议，若对应设计是有意为之可保留（只有需要把警告当阻断项时才额外加 `--strict`）。导入后在第一人称走一圈，重点复查出入口、低梁、楼梯与透明材质边界。

字段与资源路径规则见 [场景包 SDK](docs/SCENE-PACK-SDK.md) 和 [世界包 SDK](docs/WORLD-PACK-SDK.md)。
