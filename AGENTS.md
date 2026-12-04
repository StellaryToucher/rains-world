# 雨的世界（cortico-world-house）维护与发版手册

> 本文件供在本仓库目录内协助作者日常维护、排查玩家反馈（GitHub Issue）与准备发版的 AI Agent 阅读。
> **与作者沟通时请使用通俗易懂的日常中文，避免堆砌开发术语。**

## 1. 目录速览

| 路径 | 作用 |
|---|---|
| `src/` | 插件后台主逻辑：Cortico `WorldDefinition` 接入、本地服务、状态持久化、世界与房子导入、在线展柜拉取 |
| `src/webui/` | Coopanion 控制台内嵌页面源码（`client.ts` = 「世界与房子」页，`native-view.ts` = 内嵌「3D 世界」舞台） |
| `dist/webui.js`, `dist/webui.css` | 由 `node scripts/build-webui.mjs` 生成的前端打包产物（**不含 `.map` 调试文件**） |
| `web/` | 3D 世界前端与唯一内置默认世界 `web/js/world-map/rainshore-town/` |
| `assets/` | 插件头像（`icon.svg` / `icon.png`）与拓展市场宣传截图（单张须 < 2 MB、最多 8 张） |
| `catalog/` | 公开在线「世界与房子」货架清单（`catalog.json` 与上架说明 `README.md`，不打入 npm 包，供插件按需拉取） |
| `tests/run.ts` | 完整自动化测试套件 |
| `scripts/` | `build-webui.mjs`（构建控制台前端）、`sync-web.mjs`（校验 `web/` 与内置世界） |
| `describe.json` | 拓展市场自描述清单，修改工具/事件/提示词后须同步重新生成 |

## 2. 日常修改后的必跑验证流程

在任何代码改动提交前，按顺序跑完以下检查（Windows PowerShell 如拦截 `.ps1`，请直接调用 `node` 或 `tsx.CMD`）：

1. **重建控制台前端与校验内置世界**：
   ```bash
   node scripts/build-webui.mjs
   node scripts/sync-web.mjs
   ```
2. **同步自描述文件并跑 Cortico 官方扩展体检**（如本机存在 Cortico 源码仓）：
   ```bash
   tsx <cortico-root>/scripts/extension-describe.ts .
   tsx <cortico-root>/scripts/extension-check.ts .
   ```
   须确认输出 `Extension check passed.`，且 `describe.json` 与代码一致。
3. **运行全量自动化测试**：
   ```bash
   tsx tests/run.ts
   ```
   须确认全部用例通过、0 失败。
4. **发版前隐私与洁净度自检**：
   - 确认 `git status` 中不含 `*.tgz`、`dist/*.map`、临时脚本或日志；
   - 确认源码、测试与文档中无个人姓名、本机绝对路径或隐私信息。

## 3. 处理玩家反馈（GitHub Issue / 市场评论）

当作者让你查看或修复玩家反馈时：
1. 若本机已安装并登录 `gh` CLI，可用 `gh issue list` / `gh issue view <编号>` 拉取最新反馈；否则请作者直接粘贴反馈文字或截图。
2. 先复现并定位根因，用简明中文向作者说明问题原因与修复思路。
3. 最小范围修复代码，补一条对应的回归测试用例到 `tests/run.ts`，按第 2 节跑通全部检查。
4. 在作者本地验证通过前，**不要擅自执行 `git push` 或 `npm publish`**。

## 4. 首次上线与后续更新清单

### 公开仓库与在线「世界与房子」货架
- 公开仓库位于 `https://github.com/StellaryToucher/rains-world`（`package.json` 已填好 `repository` / `homepage` / `bugs`）。
- 在线资源库清单默认指向 `catalog/catalog.json`（主地址 GitHub Raw + jsDelivr 镜像自动回退）。上架新世界包或房子包时，只需将 `.zip` 传至本仓库 Releases、封面放进 `catalog/covers/`，并在 `catalog/catalog.json` 添一条记录推送至 `main` 即可，详见 `catalog/README.md`（无需发新版插件）。

### 发新版本到 Cortico 拓展市场（npm）
1. 在 `package.json` 递增版本号（例如 `0.5.0` → `0.5.1`）；
2. 在 `CHANGELOG.md` 顶部新增对应 `## <版本号>` 小节；
3. 完整执行第 2 节全部构建、自描述生成、官方体检与测试；
4. 用 `npm pack --dry-run` 确认打包文件清单与体积干净无冗余；
5. **经作者明确确认后**，执行 `npm publish`、`git push` 并创建对应的 `v<版本号>` GitHub Release；
6. 确认新版本已在 npm 生效，**再征得作者同意后**，向 `Pal-AI-Lab/cortico-extensions` 提交一条官方自助同步 Issue，触发拓展市场立即同步新版本与封面图标：
   ```bash
   gh issue create --repo Pal-AI-Lab/cortico-extensions --title "[sync] cortico-world-house" --body "package: cortico-world-house"
   ```
