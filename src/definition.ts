/** 雨的世界 World 定义（cortico.api = 6）。 */
import { existsSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { WorldDefinition } from 'cortico/world.ts'
import { HOUSE_CONFIG_GROUP, HOUSE_DEFAULTS, houseConfigGroups, resolveDefaultHouseDir, visitorHelperUrl, type HouseConfigSection } from './config.ts'
import { resolveDesktopPetWebDir, scanSharedFigures } from './figures.ts'
import { isAllowedCatalogUrl } from './scene-catalog.ts'
import { HOUSE_GO_SPEC, HOUSE_LOOK_SPEC } from './tools.ts'
import { scanScenes } from './scene-registry.ts'
import { HouseWorld } from './world.ts'
import { listWorldCatalog, type WorldScanOptions } from './world-meta.ts'

let lastKnownFigureDirs: { figuresDir?: string; webDir?: string } = {}
let lastKnownHouseConfig: HouseConfigSection | undefined
let lastKnownWorldsDir: string | undefined
let lastKnownDefaultWorldsDir: string | undefined

export interface HouseDeps {
  dataDir: string
  botDir?: string
  repoRoot?: string
  timezone: string
  botName: string
}

export function createHouseWorld(cfg: HouseConfigSection, deps: HouseDeps): HouseWorld {
  lastKnownHouseConfig = cfg
  lastKnownDefaultWorldsDir = join(deps.dataDir, 'worlds')
  lastKnownWorldsDir = cfg.worldsDir?.trim() ? resolve(cfg.worldsDir.trim()) : lastKnownDefaultWorldsDir
  lastKnownFigureDirs = {
    figuresDir: join(deps.dataDir, 'figures'),
    webDir: resolveDesktopPetWebDir({ repoRoot: deps.repoRoot, botDir: deps.botDir }),
  }
  return new HouseWorld({
    cfg,
    dataDir: deps.dataDir,
    botDir: deps.botDir,
    repoRoot: deps.repoRoot,
    timezone: deps.timezone,
    botName: deps.botName,
  })
}

export const HOUSE: WorldDefinition<HouseConfigSection> = {
  id: 'house',
  label: '雨的世界',
  defaults: () => ({ ...HOUSE_DEFAULTS }),
  describe: {
    tools: [
      {
        name: HOUSE_GO_SPEC.name,
        description: HOUSE_GO_SPEC.description,
        parameters: HOUSE_GO_SPEC.parameters,
        tags: HOUSE_GO_SPEC.tags,
        summary: {
          zh: '环顾当前世界、查探场景格局、切换场景或点位、换装、做动作或在 3D 画面里显示短暂气泡',
          en: 'Look around, peek at a scene, switch scenes or spots, change outfit, gesture, or show a transient 3D scene bubble',
        },
      },
      {
        ...HOUSE_LOOK_SPEC,
        summary: {
          zh: '直接查看当前位置的实时 3D 画面，可看附近、片区、全图或场景内部',
          en: 'See a live 3D image of your current location at one of three map scales or from inside the scene',
        },
      },
    ],
    events: [
      {
        type: 'house.chat',
        description: {
          zh: '对方从 3D 沙盘或第一人称游览界面发来的对话消息',
          en: 'A message sent by the user from the 3D sandbox or first-person visit view',
        },
        trigger: 'preempt',
      },
      {
        type: 'house.ambient',
        description: {
          zh: '窗外变天落雨或久待入夜亮灯时的静默感官微感（仅 piggyback 搭车投递，绝不单独唤醒）',
          en: 'Silent piggyback sensory note when rain starts outside or evening lamps turn on',
        },
        trigger: 'piggyback',
      },
      {
        type: 'house.context',
        description: {
          zh: '开机/交接首轮位置锚点、可用场景目录变动或外部切场时的静默背景事实（仅随已有投递附带，绝不单独唤醒）',
          en: 'Silent delivery-time factual note for session location anchor, catalog changes, or external scene switches',
        },
        trigger: 'piggyback',
      },
    ],
  },
  configOptions: (kind, language) => {
    const en = language === 'en'
    if (kind === 'house.mapTheme') {
      const worldsDir = lastKnownHouseConfig?.worldsDir
      lastKnownWorldsDir = worldsDir?.trim() ? resolve(worldsDir.trim()) : lastKnownDefaultWorldsDir
      const extraWorldDirs = [...new Set([lastKnownWorldsDir, lastKnownDefaultWorldsDir].filter(dir => dir !== undefined))]
      const worldOptions: WorldScanOptions = {
        houseDir: lastKnownHouseConfig?.houseDir?.trim() || resolveDefaultHouseDir(),
        worldsDir,
        extraWorldDirs,
      }
      return listWorldCatalog(worldOptions).map(world => {
        const label = world.optionLabel ?? world.name
        return { value: world.id, label: typeof label === 'string' ? label : (en ? label.en || label.zh : label.zh || label.en) || world.id }
      })
    }
    if (kind !== 'house.outfit') return []
    const options: Array<{ value: string; label: string }> = [
      { value: '', label: en ? 'Auto (follow Desktop Pet)' : '自动（跟随桌宠当前形象）' },
    ]
    const webDir = lastKnownFigureDirs.webDir ?? resolveDesktopPetWebDir()
    const { figures } = scanSharedFigures({ figuresDir: lastKnownFigureDirs.figuresDir, webDir })
    for (const pack of figures) {
      const packLabel = en ? pack.nameEn : pack.name
      options.push({ value: pack.outfitId, label: packLabel })
      if (pack.axes.length === 1 && pack.axes[0]!.options.length > 1) {
        for (const opt of pack.axes[0]!.options) {
          options.push({ value: `${pack.outfitId}:${opt.id}`, label: `${packLabel} · ${opt.name}` })
        }
      } else if (pack.presets.length > 1 && pack.axes.length > 1) {
        for (const preset of pack.presets) {
          options.push({ value: `${pack.outfitId}:${preset.id}`, label: `${packLabel} · ${preset.name}` })
        }
      }
    }
    return options
  },
  preflight: (ctx) => {
    const cfg = ctx.cfg
    if (!Number.isInteger(cfg.port) || cfg.port < 1024 || cfg.port > 65535) {
      throw new Error('worlds.house.port 须为 1024..65535 的整数端口')
    }
    const dir = String(cfg.houseDir ?? '').trim() || resolveDefaultHouseDir()
    let hasShell = false
    try { hasShell = Boolean(dir && statSync(join(resolve(dir), 'index.html')).isFile()) } catch { /* Missing or inaccessible. */ }
    if (!hasShell) {
      throw new Error(`找不到雨的世界前端入口 index.html：${dir || '(空)'}`)
    }
    if (cfg.scenesDir?.trim()) {
      const installDir = resolve(cfg.scenesDir.trim())
      const { scenes, problems } = scanScenes({
        ...cfg, houseDir: dir, installDir, trustedAdaptersFile: join(installDir, '.trusted-adapters.json'),
      })
      if (!scenes.length && problems.length) throw new Error(`worlds.house.scenesDir：${problems.join('；')}`)
    }
    if (cfg.worldsDir?.trim()) {
      const wRoot = resolve(cfg.worldsDir.trim())
      const hRoot = resolve(dir)
      const rel = relative(hRoot, wRoot)
      if (rel === '' || (rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))) {
        throw new Error('worlds.house.worldsDir 不能位于 3D 前端目录内')
      }
      if (existsSync(wRoot) && !statSync(wRoot).isDirectory()) {
        throw new Error('worlds.house.worldsDir 须为可用目录路径')
      }
    }
    if (cfg.visitorHelperUrl?.trim() && !visitorHelperUrl(cfg.visitorHelperUrl)) {
      throw new Error('worlds.house.visitorHelperUrl 须为本机 HTTP(S) 地址')
    }
    if (cfg.packCatalogUrl?.trim() && !isAllowedCatalogUrl(cfg.packCatalogUrl.trim())) {
      throw new Error('worlds.house.packCatalogUrl 仅支持 https://（或本机 http://127.0.0.1 / localhost）地址')
    }
    if (cfg.sceneCatalogUrl?.trim() && !isAllowedCatalogUrl(cfg.sceneCatalogUrl.trim())) {
      throw new Error('worlds.house.sceneCatalogUrl 仅支持 https://（或本机 http://127.0.0.1 / localhost）地址')
    }
    if (!Number.isFinite(cfg.idleRoamMinutes) || cfg.idleRoamMinutes < 0 || cfg.idleRoamMinutes > 240) {
      throw new Error('worlds.house.idleRoamMinutes 须在 0..240 分钟之间')
    }
    if (!Number.isFinite(cfg.ambientDailyCap) || cfg.ambientDailyCap < 0 || cfg.ambientDailyCap > 20) {
      throw new Error('worlds.house.ambientDailyCap 须在 0..20 条之间')
    }
    if (!Number.isFinite(cfg.selfHoldMinutes) || cfg.selfHoldMinutes < 10 || cfg.selfHoldMinutes > 240) {
      throw new Error('worlds.house.selfHoldMinutes 须在 10..240 分钟之间')
    }
  },
  create: (ctx) =>
    createHouseWorld(ctx.cfg, {
      dataDir: ctx.dataDir,
      botDir: ctx.botDir,
      repoRoot: ctx.repoRoot,
      timezone: ctx.timezone,
      botName: ctx.botName,
    }),
}

export { HOUSE_CONFIG_GROUP, houseConfigGroups }
