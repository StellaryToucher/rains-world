# Changelog

## 0.5.3

- 在拓展市场中英双语简介与 `README.md` 中新增本插件玩家反馈与世界包创作交流 QQ 群（`541693645`，第三方作者交流群）。

## 0.5.2

- 修复全新安装（无历史存档）启动时 3D 桌宠外观可能被更早的历史换装事件覆盖的问题：在采用 `config.json` 当前桌宠皮肤作为初始外观时同步初始化 `outfitAtMs`，防止旧的 `desktop-pet.figure` 事件反向覆盖实时装扮。
- 支持自动扫描 `desktopPetWebDir` 下新增的官方内置桌宠形象（如 `kitten`），不再写死仅限 `coo` 与 `whale`，同时保持 `coo`、`whale` 靠前排序，并同步放通静态资源、缩略图与沙箱 iframe CSP。
- 优化拓展市场中英双语简介排版，改用纯文本圆点分条，避免在搜索卡片列表中露出原始 `**` 符号。

## 0.5.1

- 修复「世界与房子 → 在线资源库」封面图在 Coopanion 内置窗口中被安全策略（CSP）拦截导致仅显示文字缩略块的问题：改为由插件后台自动拉取远程封面图（支持 GitHub 与 jsDelivr 双线路镜像回退、光栅图片魔数安全校验、1 MiB 上限与 30 分钟内存缓存）并转为内嵌 `data:` 图片返回，同时对已安装的本地包支持本地封面兜底。
- 更新拓展市场封面图标为全新雨岸微缩町主题插画头像（`assets/icon.png`，512×512）。

## 0.5.0

- 将全新打磨的「雨岸微缩町（Rainshore Town）」设为唯一内置默认世界（不足 0.6 MB，自带双层和风主角住宅、露天桧木汤池、河畔长椅、双层黑胶书咖内楼梯、运河拱桥、商业街与 24 个生活点位，开箱即住且无需脚本弹窗）；移出旧版内置经纬四境与 6 栋离线房子，大幅精简安装包体积。
- 升级室内体验与行进路线：支持「智能随伙伴剖切 / 完整外观 / 全镇剖视」三模式自由切换，修复多楼层剖切悬空与黑胶书咖室内连通；补齐桥面坡度插值与全部 552 对点位无穿模寻路；升级内嵌桌宠 2D 硬件深度轮廓遮挡与近平面保护，消除俯视漏洞与第一人称擦肩闪烁。
- 打通桌面桌宠到 3D 世界的睡/坐/起身姿态同步：桌面桌宠入睡、在床/沙发/暖桌小憩、以及拖拽/拍醒/走动起身均会自然同步到 3D 画面，同时修复边走边睡与楼上落地时序冲突。
- 全面打磨控制台与第一人称交互：合并为「3D 世界」与「世界与房子」两页入口，支持整页直接拖放 `.zip` 自动识别安装与一键切回宜居大世界；修复输入框内按 `H`/`V`/`M`/`Esc` 误触发快捷键、关闭第一人称对话后按键失灵、衣橱换装保存及换装实时热刷新等体验细节。
- 新增 3D 画面 3 步新手引导小卡片与顶部「？」重看按钮，更新 7 张 16:9 商店展示截图与中英双语简介，并清理调试 `.map` 文件与测试残留。

## 0.4.14

- Allow `world.json` to declare optional `spots`, `defaultSpot`, and `sensory` (matching `scene.json` spot schema) and accept `plots: []` when `spots` is present, so all-in-one worlds support full companion residency (`house_go`, `house_look`, sit/lie/sleep poses, persistence, sandbox walking, and first-person visit).
- Capture and render the 360° real-world `worldBackdrop` panorama when entering placed indoor scene packs from first-person visit mode (`web/js/visit/main.js`), and allow `backdrop.js` sky dome scaling down to tight indoor `camera.far` bounds.
- Fix the standalone first-person visit Draco decoder URL in `web/js/scenes/generic-scene-adapter.js` (`houseModuleUrl`) so Draco-compressed indoor scene packs load under `/js/visit/index.html` without `/js/visit/vendor/...` 404s.

## 0.4.13

- Show the companion's Coopanion avatar in the world header, with a small house emblem when no avatar is available.
- Display the companion's world name in the header and give longer titles more room.
- Show the selected Desktop Pet figure portrait in both Coopanion and the standalone browser, with fallbacks to the default figure portrait and companion avatar.
- Simplify the Configuration tab to six everyday settings while preserving existing configuration keys and weather service disclosures.
- Harden third-party adapter compatibility across `world-shell.js`, `host.js`, and `generic-scene-adapter.js`: support flat `lighting` shorthands and partial keyframes with safe defaults, accept native `THREE.Fog`/`THREE.FogExp2` in `renderPreset.fog`, guard missing `camera`/`getRooms`/`onAttach`/`onDetach` hooks, and safely ignore nullish inputs in `disposeObject3D`.
- Distill `creator-kit/AGENT-GUIDE.md`, `creator-kit/PROMPTS.md`, and `src/creator-kit.ts` into a compact 1-page interface contract plus short prompts (treating `docs/*` and `FIRST-PERSON-GUIDE.md` as on-demand references instead of required upfront reading).

## 0.4.12

- Enable default sun shadows and automatic slab-scaled shadow bounds in `mountDeclarativeWorldMap` (`web/js/world-map/world-shell.js`), respect optional `model.castShadow` / `model.receiveShadow` flags (`web/js/world-map/map-engine.js`), and accept custom `lighting` overrides without overwriting them.
- Add four informational performance and host-lighting warnings to `creator-kit/tools/pack-check.mjs`: `model-materials` (`> 250` materials), `script-reflector-unthrottled` (uncontrolled `Reflector` without `onBeforeRender`), `script-point-lights` (`>= 6` dynamic `PointLight`s), and `script-double-lighting` (global lights added over `mountDeclarativeWorldMap` without a custom `lighting` override).
- Document objective host-lighting behavior and WebGL rendering cost facts (without prescribing artistic style or hard caps) in `creator-kit/AGENT-GUIDE.md` and `docs/WORLD-PACK-SDK.md`.

## 0.4.11

- Explicitly forbid Creator Kit agents from controlling the user's desktop, browser, or Coopanion app or writing directly into Coopanion folders; instruct agents to deliver ZIP paths only.
- Clarify `update(frame)` (`frame.dt`) and `advance(frame)` (`return { lighting, placement }`, or omit overriding `advance`) in `WORLD-PACK-SDK.md` and `AGENT-GUIDE.md`, and note static mesh merging for smooth performance.
- Upgrade `pack-check.mjs` to detect `advance()` methods missing `return` (`script-advance-return`), bare `dt`/`delta` parameter misuse (`script-frame-arg`), and high mesh primitive counts (`model-draw-calls`).
- Add a runtime circuit breaker in `web/js/core/host.js` so faulty third-party `adapter.advance` / `adapter.update` scripts fall back safely with a diagnostic banner instead of crashing the render loop to a blank white screen.

## 0.4.10

- Redesign Creator Kit prompts (`zh`/`en`) and `AGENT-GUIDE.md` so the agent inspects local tools, asks plain-language questions, and shares a brief plan for confirmation before creating files or modeling.
- Remove artificial creative restrictions across Creator Kit docs and prompts: stop forcing template copying, zero-script preference, hardcoded plot counts, or `--strict` warning blocks; keep `adapter.js` and plain GLBs as equal creative choices.
- Update `FIRST-PERSON-GUIDE.md`, `web/docs/creating.html`, and the console Creator Kit drawer copy to reflect the interactive workflow.

## 0.4.9

- Ship the Stage 3 Agent-First Creator Kit with bilingual prompts, an Agent Guide, a first-person walkability guide, both pack SDKs, and two walkable GLB templates.
- Add the zero-dependency `pack-check.mjs` validator and ZIP packer for manifest, geometry, route, and Coopanion CSP checks.
- Add a one-click kit download and prompt drawer to the Scenes and Worlds panels, and serve the creator guides and kit through the local creator page.
- Support both `scene-sdk` and `/js/scenes/generic-scene-adapter.js` in trusted scene adapters in the native console.

## 0.4.8

- Default `syncWeather` to `false`, disclose `open-meteo.com` and `wttr.in` weather endpoints in configuration descriptions, map `wttr.in` numeric weather codes to fixed Chinese weather labels without echoing third-party free text, and sanitize city labels.
- Enforce an explicit same-origin `Origin` header check on `POST /api/chat/send` and document the passive read-only desktop posture listener.
- Remove `requires-extension` from `cortico.tags`, exclude `dist/webui.js.map` from the packed npm tarball (`files`), and add a privacy and security boundaries section to `README.md`.

## 0.4.7

- Sync `sit`, `sleep`, `stand`, `walk`/`run` locomotion (`still`, `place`, `walk`, `stop-walk`), facing, speech mouth (`talk`), and day/night `theme` to the embedded Desktop Pet `/figure-frame` iframe in Coopanion.
- Widen the embedded Desktop Pet `/figure-frame` horizontal runway (`PET_W = 1152`) and compensate `translateX` with `layout.x` on each rendered frame so walking/running stays horizontally centered without sliding or clipping.

## 0.4.6

- Release pointer lock and open `#visitControls` when `Escape` is pressed while walking in fullscreen first-person (`visit`) mode, and explicitly close `#visitPetDialog` on `Escape` even when Keyboard Lock is active.
- Scope `navigator.keyboard.lock(['Escape'])` to first-person (`visit`) fullscreen only so `sandbox` fullscreen exits normally on short-press `Esc`, and dynamically sync the lock across `sandbox` <-> `visit` mode switches while remaining in fullscreen.

## 0.4.5

- Lock `Escape` via the Keyboard Lock API while in fullscreen, remove the accidental windowed pseudo-fullscreen fallback when native fullscreen exits, and add `tabindex="-1"` on the first-person canvas so `Esc` closes the first-person menu and resumes walking cleanly without shrinking Coopanion.
- Add WebGL2 GPU depth-buffer occlusion probing (with 6-band vertical clipping) for Coopanion's DOM-projected Desktop Pet figure so Coo is properly hidden or clipped behind walls, bridges, stairs, and buildings instead of showing through geometry.

## 0.4.4

- Fix embedded Desktop Pet `iframe` dark-mode white backdrop, hair-edge framing (`floorY: 986`, `S: 1.88 / 2.66`), disabled autonomous in-frame roaming, and fixed HUD `z-index` layering so the projected character never overlaps panels (`e0d90eb` + cache-busted `0.4.4`).
- Replace the narrow-viewport bottom-sheet layout with a collapsible right-side drawer (`☰ 面板` / `✕ 收起面板`), single-row compact top bar with automatic world-picker dropdown and dynamic `--panel-top`, preserve the collapsible `#log` chat pill in compact Coopanion windows, and rewrite `dvh`/`dvw` units to `cqh`/`cqw` in Shadow DOM stylesheets.

## 0.4.3

- Mount the 3D world and first-person visit directly in the Coopanion console with same-origin assets, chat and live updates.
- Keep fullscreen active across view changes and use a JavaScript Draco decoder under the console CSP.

## 0.4.2

- 控制台新增首个「3D 世界」内嵌舞台页签，直接在 Coopanion 内实时浏览与操作 3D 世界、切换第一人称并支持一键全屏（同步兼容跨端口内嵌聊天图片查看）。

## 0.4.1

- 导入世界包支持受 SHA-256 显式信任的自定义 ESM 渲染脚本与共享 `world-sdk`。
- 含脚本世界包在导入阶段强制校验显式脚本信任，并在控制台为已安装的未信任世界提供「信任并启用脚本」确认入口。
- 递增版本号刷新控制台不可变资源缓存（`/assets/extensions/cortico-world-house/0.4.1/webui.{js,css}`）。

## 0.4.0

- 首次以「雨的世界（Rain's World）」独立公开发布，内建经纬四境（Meridian Isles）旗舰五岛群岛大世界与 46 款通用街景摆件，开箱适配 Coopanion 与独立 Cortico（搭配 `cortico-world-desktop-pet`）。
- 彻底解耦「合院坡檐」并实现完整 0 场景户外空态：新玩家首次进入将落脚于经纬四境户外广场，支持说话、动作、换装、户外拍照与第一人称街区游览；卸载最后一个建筑后可平滑回到户外广场。
- 新增新手选房引导（支持一键预览经纬四境 5 套推荐建筑、从离线展柜单选含经典合院、或暂不选房子先逛大世界），全部含脚本场景包均走 SHA-256 校验与显式信任确认。
- 新增内置离线创作者文档入口（`/docs/creating.html`）及去私人化的 `SCENE-PACK-SDK.md` / `WORLD-PACK-SDK.md`，解耦第一人称游览页面与通用桌宠形象展示，并补齐商店图标、截图与中英双语元数据。
