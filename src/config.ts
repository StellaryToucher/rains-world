/**
 * 「雨的世界」World 配置段：worlds.house（支持纯观景模式 ↔ 自主居住与环境微感）。
 */
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Language } from 'cortico/core/language.ts'
import type { ConfigGroup } from 'cortico/core/types.ts'
import { resolveAvailableWorldIds } from './world-meta.ts'

export type WorldMapThemeId = string
export const WORLD_THEME_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/i

export function normalizeWorldMapThemeId(raw: unknown, allowedIds: ReadonlySet<string> = resolveAvailableWorldIds(resolveDefaultHouseDir())): WorldMapThemeId {
  if (typeof raw === 'string' && WORLD_THEME_ID_RE.test(raw) && allowedIds.has(raw)) return raw
  return allowedIds.has('rainshore-town') ? 'rainshore-town' : allowedIds.values().next().value ?? 'rainshore-town'
}

export function resolveDefaultHouseDir(): string {
  return resolve(fileURLToPath(new URL('../web', import.meta.url)))
}

export function visitorHelperUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined
  try {
    const url = new URL(raw.trim())
    if ((url.protocol === 'http:' || url.protocol === 'https:') &&
        ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && !url.username && !url.password) return url.href
  } catch { /* Optional local integration. */ }
  return undefined
}

export interface HouseConfigSection {
  /** World 总开关（重启或 WebUI 激活生效）。 */
  enabled: boolean
  /** 自主居住开关：开启后提供场景/衣橱说明与 house_go 工具及感官回执；关闭则退回纯观景模式（0 额外上下文）。 */
  aware: boolean
  /** 新玩家默认打开的 3D 大世界主题，候选项来自可用世界包。 */
  defaultMapTheme: WorldMapThemeId
  /** 第二层静默微感：变天落雨或久待入夜亮灯时顺带提一句环境感受（绝不单独吵醒）。 */
  ambientSense: boolean
  /** 每天最多送几条静默环境微感（0 = 不送）。 */
  ambientDailyCap: number
  /** 旧版配置兼容字段（保留读取避免旧 config.json 报错，不再在设置界面展示）。 */
  selfHoldMinutes: number
  /** 本机雨的世界 HTTP + SSE 监听端口（默认 7791；被外部占用时自动退避并在释放后迁回）。 */
  port: number
  /** 雨的世界静态前端根目录。 */
  houseDir: string
  scenesDir: string
  worldsDir: string
  /** 可选在线世界与房子展柜清单地址（指向 catalog.json；留空则仅使用本地导入）。 */
  packCatalogUrl: string
  /** 旧版在线场景包展柜目录兼容字段（若 packCatalogUrl 留空则回退读取）。 */
  sceneCatalogUrl: string
  visitorHelperUrl?: string
  defaultScene: string
  /** 默认装扮 id。 */
  defaultOutfit: string
  /** 旁路同步桌宠说话与表情动作（pet_say / pet_ask / pet_act）。 */
  syncPetSpeech: boolean
  /** 旁路跟随桌宠换装（pet_set / desktop-pet.figure）。 */
  syncPetOutfit: boolean
  /** 读取已落盘的当前活动及同步书桌留痕。 */
  syncLife: boolean
  /** 为明确的卧床睡眠呈现被子和暗灯。 */
  nightSleep: boolean
  /** 旧版配置兼容字段（保留读取避免旧 config.json 报错，不再在设置界面展示）。 */
  idleRoamMinutes: number
  /** 每 30 分钟后台静默同步现实天气（可选，默认关闭；下雨时场景自动落微雨）。 */
  syncWeather: boolean
  /** 天气查询城市名（如“杭州”“上海”；留空且开启天气同步时按网络所在地识别）。 */
  weatherCity: string
}

export const HOUSE_DEFAULTS: HouseConfigSection = {
  enabled: false,
  aware: true,
  defaultMapTheme: 'rainshore-town',
  ambientSense: true,
  ambientDailyCap: 3,
  selfHoldMinutes: 60,
  port: 7791,
  houseDir: resolveDefaultHouseDir(),
  scenesDir: '',
  worldsDir: '',
  packCatalogUrl: '',
  sceneCatalogUrl: '',
  visitorHelperUrl: '',
  defaultScene: '',
  defaultOutfit: '',
  syncPetSpeech: true,
  syncPetOutfit: true,
  syncLife: true,
  nightSleep: true,
  idleRoamMinutes: 35,
  syncWeather: false,
  weatherCity: '',
}

/**
 * Only everyday settings are shown in the config tab. Advanced, sync, and legacy
 * keys remain supported in HOUSE_DEFAULTS and config.json: defaultOutfit,
 * syncPetSpeech, syncPetOutfit, ambientDailyCap, syncLife, nightSleep, port,
 * defaultScene, visitorHelperUrl, sceneCatalogUrl, scenesDir, worldsDir, houseDir,
 * selfHoldMinutes, and idleRoamMinutes.
 */
export function houseConfigGroups(language: Language = 'zh'): ConfigGroup[] {
  const en = language === 'en'
  const general: ConfigGroup = {
    id: 'world:house',
    owner: 'world:house',
    schema: {
      type: 'object',
      title: en ? 'General' : '基础设置',
      description: en
        ? "Set how your companion uses the 3D world, which map opens first, and whether to sync weather."
        : '设置角色在 3D 世界里的活动、起始地图和天气联动。',
      properties: {
        'worlds.house.enabled': {
          type: 'boolean',
          title: en ? "Enable Rain's World" : '启用雨的世界',
          'x-hot': false,
          description: en
            ? 'Start the local 3D world webpage and connect it to your companion.'
            : '开启后启动本地 3D 世界网页并与角色实时联动。',
        },
        'worlds.house.aware': {
          type: 'boolean',
          title: en ? 'Autonomous roaming & room awareness' : '让角色自主走动与感知房间',
          'x-hot': false,
          description: en
            ? 'On: your companion knows the rooms and can move, change outfits, or visit scenes via house_go. Off: view-only mode with zero extra context cost.'
            : '开启：角色知道房间和可去的地方，能自己走动、换装或出门串门；关闭：只作为纯观景画面，不占用额外对话上下文。切换后重启生效。',
        },
        'worlds.house.defaultMapTheme': {
          type: 'string',
          title: en ? 'Default 3D world map' : '默认大世界地图',
          'x-options': 'house.mapTheme',
          'x-hot': true,
          description: en
            ? 'Starting world until a companion world has been selected. Use the switch button in the 3D map to change the companion’s current world.'
            : '角色还未手动选过世界时使用的起始地图。要切换角色当前所在的世界，请在 3D 地图里打开目标主题，再点角色切换按钮。',
        },
        'worlds.house.ambientSense': {
          type: 'boolean',
          title: en ? 'Gentle rain & dusk notes' : '下雨与入夜轻提醒',
          'x-hot': true,
          description: en
            ? 'Adds a short note to the next regular conversation when rain starts or evening lamps come on. Limited to three notes per day by default.'
            : '下雨或傍晚亮灯时，在下次对话里顺带提一句。默认每天最多三次。',
        },
        'worlds.house.syncWeather': {
          type: 'boolean',
          title: en ? 'Sync real-world weather' : '同步现实天气（下雨自动落雨）',
          'x-hot': true,
          description: en
            ? 'Optional (off by default). When enabled, checks weather every 30 minutes via open-meteo.com (if city is set) or wttr.in (auto by egress IP) and adds rain effects when it rains.'
            : '可选（默认关闭）。开启后每 30 分钟查询一次天气（填城市走 open-meteo.com，留空按出口网络走 wttr.in），下雨时自动飘微雨。',
        },
        'worlds.house.weatherCity': {
          type: 'string',
          title: en ? 'Weather city (optional)' : '天气城市（留空自动识别）',
          'x-hot': true,
          description: en
            ? 'City name or coordinates (e.g. "Tokyo" or "30.27,120.15") for open-meteo.com. Leave blank to auto-detect via wttr.in when weather sync is enabled.'
            : '填城市名（如“杭州”“上海”）或经纬度（走 open-meteo.com）；留空且开启天气同步时按当前网络出口通过 wttr.in 自动识别。',
        },
      },
    },
  }
  return [general]
}

export const HOUSE_CONFIG_GROUP: ConfigGroup = houseConfigGroups('zh')[0]!
