# 在线世界与房子货架维护说明（`catalog/catalog.json`）

本目录下的 [`catalog.json`](./catalog.json) 是「雨的世界（Rain's World）」插件中 **「世界与房子 → 在线资源库」** 读取的公开货架目录。

用户打开「世界与房子」页或点击「刷新资源库」时，插件会按需拉取本文件（默认优先读取 GitHub Raw，失败时自动回退至 jsDelivr 公开镜像），**无需升级插件版本即可让老玩家看到并一键安装新上架的世界或房子**。

## 上架一个新世界包的 2 个步骤

1. **上传 `.zip` 压缩包与封面图**
   - 在本仓库的 **Releases** 新建或更新一个 Release（例如 `packs-2026-12`），上传验证通过的世界包 `.zip`（上限 40 MiB）；
   - 将封面图（推荐 `16:9` `.webp` / `.jpg`）放进本目录的 `catalog/covers/<id>.webp`（可使用相对路径 `covers/<id>.webp`，自动走同一镜像线路）。
2. **在 `catalog/catalog.json` 中添一条记录并提交**
   - 计算 `.zip` 的 SHA-256（PowerShell：`Get-FileHash <file>.zip -Algorithm SHA256`）与精确字节数；
   - 在 `worlds`（独立世界）或 `scenes`（独立房子）数组中添加条目并推送到 `main` 分支即可生效。

## 条目格式示例

```json
{
  "id": "alpine-lodge",
  "kind": "world",
  "version": "1.0.0",
  "name": {
    "zh": "云杉雪顶木屋驿站",
    "en": "Spruce Peak Chalet"
  },
  "summary": {
    "zh": "雪溪石桥、红色缆车、篝火空地与露天温泉木屋，开箱即住。",
    "en": "Snowy alpine chalet with cable car, stone bridge, campfire, and hot spring."
  },
  "cover": "covers/alpine-lodge.webp",
  "url": "https://github.com/StellaryToucher/rains-world/releases/download/packs-v1/alpine-lodge.zip",
  "mirrors": [
    "https://gh-proxy.com/https://github.com/StellaryToucher/rains-world/releases/download/packs-v1/alpine-lodge.zip"
  ],
  "sizeBytes": 4200000,
  "sha256": "<64位小写SHA-256>",
  "spotCount": 18,
  "plotCount": 0,
  "liveable": true,
  "hasScripts": false
}
```
