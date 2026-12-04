# Prompt Templates · 可复制提示词

在 Claude Code、Codex、Cursor 或 Antigravity 中打开解压后的 `rains-world-creator-kit`，复制任意一段发给你的 Agent 即可。

## Scene Pack · 场景包

**中文**

```text
在解压后的 rains-world-creator-kit 目录里工作，先读一页纸的 AGENT-GUIDE.md（docs/ 和 FIRST-PERSON-GUIDE.md 当字典按需查即可，不用全读）。

我们要一起做一个场景包（建筑、房间或任意独立空间）。

先别急着动手，先跟我对齐想要的风格和想法再开干；建模工具、纯 GLB 或自定义 adapter.js 全部自由发挥。

只在当前目录操作，不要擅自操控我的桌面或 Coopanion。做完运行 `node tools/pack-check.mjs <pack-dir> --pack <out.zip>` 修完 ERROR，把 ZIP 路径交给我就好。

想法（可留空）：[想做的空间、氛围或故事]
```

**English**

```text
Work inside the unzipped rains-world-creator-kit folder. Read the 1-page AGENT-GUIDE.md (treat docs/ and FIRST-PERSON-GUIDE.md as on-demand references—no need to read them upfront).

We are creating a Scene Pack (building, room, or any standalone space).

Do not start building yet: briefly align on vibe and plan with me first; modeling tools, plain GLBs, or custom adapter.js are all up to you.

Stay strictly inside this folder—do not take over my desktop or Coopanion. When done, run `node tools/pack-check.mjs <pack-dir> --pack <out.zip>`, fix any ERROR, and hand me the ZIP path(s).

Idea (optional): [space, mood, or story]
```

## World Pack · 世界包

**中文**

```text
在解压后的 rains-world-creator-kit 目录里工作，先读一页纸的 AGENT-GUIDE.md（docs/ 和 FIRST-PERSON-GUIDE.md 当字典按需查即可，不用全读）。

我们要一起做一个世界包（街区、小岛、庭院或任意大世界）。

先别急着动手，先跟我对齐想要的风格和想法再开干；建模工具、纯 GLB 或自定义 adapter.js 全部自由发挥。

只在当前目录操作，不要擅自操控我的桌面或 Coopanion。做完运行 `node tools/pack-check.mjs <pack-dir> --pack <out.zip>` 修完 ERROR，把 ZIP 路径交给我就好。

想法（可留空）：[地貌、街区、氛围或故事]
```

**English**

```text
Work inside the unzipped rains-world-creator-kit folder. Read the 1-page AGENT-GUIDE.md (treat docs/ and FIRST-PERSON-GUIDE.md as on-demand references—no need to read them upfront).

We are creating a World Pack (neighborhood, island, courtyard, or any custom world).

Do not start building yet: briefly align on vibe and plan with me first; modeling tools, plain GLBs, or custom adapter.js are all up to you.

Stay strictly inside this folder—do not take over my desktop or Coopanion. When done, run `node tools/pack-check.mjs <pack-dir> --pack <out.zip>`, fix any ERROR, and hand me the ZIP path(s).

Idea (optional): [terrain, neighborhood, atmosphere, or story]
```

## Paired World + Scenes · 配套小世界与场景包

**中文**

```text
在解压后的 rains-world-creator-kit 目录里工作，先读一页纸的 AGENT-GUIDE.md（docs/ 和 FIRST-PERSON-GUIDE.md 当字典按需查即可，不用全读）。

我们要一起做一个配套小世界和若干场景包（用 worldMap.plot 关联地块，交付时注明先装世界再装场景）。

先别急着动手，先跟我对齐想要的风格和想法再开干；建模工具、纯 GLB 或自定义 adapter.js 全部自由发挥。

只在当前目录操作，不要擅自操控我的桌面或 Coopanion。做完运行 `node tools/pack-check.mjs <pack-dir> --pack <out.zip>` 修完 ERROR，把 ZIP 路径交给我就好。

想法（可留空）：[共同主题、想做的建筑或氛围]
```

**English**

```text
Work inside the unzipped rains-world-creator-kit folder. Read the 1-page AGENT-GUIDE.md (treat docs/ and FIRST-PERSON-GUIDE.md as on-demand references—no need to read them upfront).

We are creating a paired World Pack plus matching Scene Pack(s) linked via worldMap.plot (note world-first install order).

Do not start building yet: briefly align on vibe and plan with me first; modeling tools, plain GLBs, or custom adapter.js are all up to you.

Stay strictly inside this folder—do not take over my desktop or Coopanion. When done, run `node tools/pack-check.mjs <pack-dir> --pack <out.zip>`, fix any ERROR, and hand me the ZIP path(s).

Idea (optional): [shared theme, buildings, or vibe]
```
