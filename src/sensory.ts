/**
 * 路线 B 空间解析与第一层（当场感官回执）、第二层（变天/入夜静默微感）文案生成。
 * 纯函数，无外部 I/O。
 */
import { findInstalledFigure, resolveFigureSelection, type InstalledFigurePack } from './figures.ts'
import { OUTFIT_OPTIONS, resolveNamedHousePlace, ROOM_LABELS, shortActivityText, SPOT_ROOM } from './mapper.ts'
import { sceneName, type SceneManifest } from './scene-registry.ts'
import type { SceneWorldPlacement, WorldMeta } from './world-meta.ts'

export const SPOT_DETAILS: Readonly<Record<string, { label: string; emoji: string }>> = {
  'living.sofa': { label: '一层客厅·宽沙发', emoji: '🎵' },
  'living.bay': { label: '一层客厅·南窗阳光茶席', emoji: '🍵' },
  'living.center': { label: '一层·客厅中央', emoji: '🏡' },
  'courtyard.deck': { label: '一层合院·红枫缘侧木廊', emoji: '🐟' },
  'kitchen.counter': { label: '一层厨房·岛台料理台', emoji: '🍳' },
  'kitchen.table': { label: '一层餐厅·木餐桌边', emoji: '🥐' },
  'kitchen.center': { label: '一层·厨房餐厅', emoji: '🏡' },
  'stairs': { label: '一层·挑空木楼梯口', emoji: '🪜' },
  'bath.sink': { label: '一层卫生间·洗手台', emoji: '🫧' },
  'entry.door': { label: '一层·玄关门口', emoji: '🌂' },
  'study.read': { label: '二层书房·阅读椅', emoji: '📖' },
  'study.desk': { label: '二层书房·靠窗书桌', emoji: '✏️' },
  'study.center': { label: '二层·书房', emoji: '📖' },
  'hall': { label: '二层·挑空廊厅', emoji: '🪴' },
  'bedroom.bed': { label: '二层卧室·双人床', emoji: '🛏️' },
  'bedroom.center': { label: '二层·卧室', emoji: '🛏️' },
  'bedroom.side': { label: '二层卧室·床边', emoji: '🛏️' },
  'terrace.swing': { label: '二层花房露台·藤编吊椅', emoji: '☁️' },
  'terrace.lounge': { label: '二层花房露台·木躺椅', emoji: '🍃' },
  'terrace.center': { label: '二层·花房露台', emoji: '🍃' },
}

export const SPOT_ALIASES: Readonly<Record<string, string>> = {
  '黑胶': 'living.sofa', 'sofa': 'living.sofa', '喝茶': 'living.bay', 'bay': 'living.bay',
  '做饭': 'kitchen.counter', 'table': 'kitchen.table',
  '看鱼': 'courtyard.deck', '锦鲤': 'courtyard.deck', 'courtyard': 'courtyard.deck',
  'bath': 'bath.sink', '门口': 'entry.door', 'entry': 'entry.door',
  'read': 'study.read', 'desk': 'study.desk', '睡觉': 'bedroom.bed', 'bed': 'bedroom.bed',
  'swing': 'terrace.swing',
}

const ROOM_ALIASES: Readonly<Record<string, string>> = {
  living: '客厅',
  study: '书房',
  kitchen: '厨房',
  bedroom: '卧室',
  terrace: '露台',
}

export function resolveHouseTarget(raw?: string, currentSpot?: string): string | null {
  if (typeof raw !== 'string') return null
  const key = raw.trim().toLowerCase().replace(/^(?:去|到|回到|回)\s*/u, '')
  if (!key) return null
  if (Object.hasOwn(SPOT_ROOM, key)) return key
  const label = Object.hasOwn(ROOM_ALIASES, key) ? ROOM_ALIASES[key]! : key
  return resolveNamedHousePlace(label, currentSpot)
    ?? (Object.hasOwn(SPOT_ALIASES, key) ? SPOT_ALIASES[key]! : null)
}

export { resolveFigureSelection as resolveOutfitSelection } from './figures.ts'

export function resolveOutfitInput(
  raw?: string,
  dynamicFigures?: readonly InstalledFigurePack[],
): string | null {
  return resolveFigureSelection(raw, dynamicFigures)?.outfit ?? null
}

export function outfitShortName(
  outfitId: string,
  dynamicFigures?: readonly InstalledFigurePack[],
  scheme?: string,
): string {
  const pack = findInstalledFigure(dynamicFigures, outfitId)
  const look = pack?.presets.find((p) => p.id === scheme)
    ?? (pack?.axes.length === 1 ? pack.axes[0]!.options.find((o) => o.id === scheme) : undefined)
  if (pack) return look ? look.name : pack.name
  const legacy = OUTFIT_OPTIONS.find((option) => {
    const selected = resolveFigureSelection(option.value)
    return selected?.outfit === outfitId && selected?.scheme === scheme
  })
  if (legacy) return legacy.label.replace(/（.*）$/u, '').trim()
  const hit = OUTFIT_OPTIONS.find((o) => o.value === outfitId)
  if (!hit) return outfitId
  return hit.label.replace(/（.*）$/u, '').trim()
}

export function formatWardrobeSummary(dynamicFigures?: readonly InstalledFigurePack[]): string {
  const items = dynamicFigures?.map((pack) => {
    const schemes = pack.presets.length ? pack.presets : pack.axes.length === 1 ? pack.axes[0]!.options : []
    return schemes.length
      ? `${pack.name}（${pack.outfitId}，${schemes.map((p) => p.name + ' ' + pack.outfitId + ':' + p.id).join('、')}）`
      : `${pack.name}（${pack.outfitId}）`
  })
  return items?.length ? items.join('、') : OUTFIT_OPTIONS.map((o) => o.label + '（' + o.value + '）').join('、')
}

export function hhmmInZone(nowMs: number, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone,
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(nowMs))
  } catch {
    const d = new Date(nowMs)
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
}

function periodPhrase(hour: number): 'dawn' | 'day' | 'dusk' | 'night' {
  if (hour >= 5 && hour < 8) return 'dawn'
  if (hour >= 8 && hour < 17) return 'day'
  if (hour >= 17 && hour < 19) return 'dusk'
  return 'night'
}

export interface SensoryContext {
  spot: string
  scene?: SceneManifest
  moved: boolean
  switched?: boolean
  transitPhrase?: string
  nowMs: number
  timezone: string
  hour: number
  weather: 'clear' | 'rain'
  weatherDesc?: string
  outfit: string
  outfitLabel?: string
  outfitChanged: boolean
  activity: string
  sleepingInBed?: boolean
  studyNote?: string
  said?: string
  wardrobeList?: string
}

function pickSceneSensoryLine(scene: SceneManifest, period: 'dawn' | 'day' | 'dusk' | 'night', weather: 'clear' | 'rain'): string {
  const s = scene.sensory
  if (!s) return ''
  if (weather === 'rain' && scene.capabilities.weather.includes('rain') && s.rain) return s.rain
  if (scene.capabilities.dayNight) {
    if (period === 'night' && s.night) return s.night
    if (period === 'dusk' && s.dusk) return s.dusk
    if ((period === 'day' || period === 'dawn') && s.day) return s.day
  }
  return s.day ?? s.night ?? s.dusk ?? ''
}

function ensureSentenceEnd(s: string): string {
  const t = s.trim()
  if (!t) return ''
  return /[。！？.!?）)]$/u.test(t) ? t : `${t}。`
}

/**
 * 第一层反馈：生成走动或环顾时的当场感官回执（纯现场光影、晴雨与器物实感，无说教或建议）。
 */
export function buildSensoryReceipt(ctx: SensoryContext): string {
  const transit = ctx.moved && ctx.transitPhrase ? ctx.transitPhrase : ''
  if (ctx.scene && ctx.scene.id !== 'courtyard') {
    const { scene, spot } = ctx
    const spotObj = scene.spots.find(s => s.id === spot)
    const label = spotObj?.label ?? spot
    const outfit = ctx.outfitLabel || outfitShortName(ctx.outfit)
    const period = periodPhrase(ctx.hour)
    const facts = [
      scene.capabilities.dayNight ? hhmmInZone(ctx.nowMs, ctx.timezone) : '',
      scene.capabilities.weather.includes('rain') ? ctx.weatherDesc || (ctx.weather === 'rain' ? '微雨' : '晴') : '',
      ctx.outfitChanged ? `已换上「${outfit}」` : `穿着「${outfit}」`,
    ].filter(Boolean)

    const head = `${transit}${ctx.moved ? '到了' : '此刻你在'}${label}（${facts.join('，')}）。`
    const details: string[] = []
    if (ctx.switched && scene.about) details.push(ensureSentenceEnd(scene.about))
    const envLine = pickSceneSensoryLine(scene, period, ctx.weather)
    if (envLine) details.push(ensureSentenceEnd(envLine))
    if (spotObj?.sense) {
      details.push(ensureSentenceEnd(spotObj.sense))
    } else if (scene.capabilities.bedPose && spotObj?.pose === 'lie') {
      details.push(ctx.sleepingInBed ? '被子已经拉好，周围灯光调成了柔和的暗光。' : '床铺平整安静。')
    }
    if (ctx.studyNote) details.push(`（桌边留痕：${ctx.studyNote}）`)
    if (ctx.activity) details.push(`正在：${shortActivityText(ctx.activity, 24)}。`)
    if (ctx.said) details.push(`3D 画面里冒出了短暂气泡：「${shortActivityText(ctx.said, 28)}」（仅 3D 场景可见，未进入对话记录）。`)
    if (ctx.wardrobeList) details.push(`衣橱现有：${ctx.wardrobeList}。`)
    return [head, ...details].filter(Boolean).join('')
  }
  const meta = SPOT_DETAILS[ctx.spot] ?? {
    label: ROOM_LABELS[SPOT_ROOM[ctx.spot] ?? 'living'] ?? ctx.spot,
    emoji: '🏡',
  }
  const timeStr = hhmmInZone(ctx.nowMs, ctx.timezone)
  const period = periodPhrase(ctx.hour)
  const outfitLabel = ctx.outfitLabel || outfitShortName(ctx.outfit)
  const wxText = ctx.weatherDesc?.trim()
    ? ctx.weatherDesc.trim()
    : ctx.weather === 'rain'
      ? '微雨'
      : period === 'night'
        ? '夜色晴朗'
        : period === 'dusk'
          ? '傍晚晴'
          : '天光晴好'

  const head = ctx.moved
    ? `${transit}到了${meta.label}（${timeStr}，窗外：${wxText}）。`
    : `此刻你在${meta.label}（${timeStr}，穿着：${outfitLabel}，窗外：${wxText}）。`

  let detail = ''
  switch (ctx.spot) {
    case 'courtyard.deck':
      detail =
        ctx.weather === 'rain'
          ? '廊檐外正飘着细雨，池面泛起一圈圈涟漪，几尾红白锦鲤听到脚步游拢到了木阶边。'
          : period === 'night'
            ? '水院边的地灯映着红枫叶影，几尾锦鲤听到动静慢慢游拢到了木廊边。'
            : '红枫树影落在木栈道上，池里的锦鲤正顺着水波游拢过来。'
      break
    case 'terrace.swing':
      detail =
        ctx.weather === 'rain'
          ? '半露天廊架外飘着细密雨丝，藤编吊椅轻轻晃着，风里带着湿润的草木气。'
          : period === 'night'
            ? '藤编吊椅轻轻晃了两下，低头能望见一楼水院亮着的暖灯和红枫。'
            : period === 'dusk'
              ? '傍晚的橘色霞光铺在露台木地板上，藤编吊椅随着坐下的动作轻轻摇晃。'
              : '藤编吊椅轻轻摇晃着，露台的花草晒着日光，能俯看楼下的水池与红枫。'
      break
    case 'terrace.lounge':
      detail =
        ctx.weather === 'rain'
          ? '露台外细雨沙沙落在花叶上，木躺椅靠在廊檐内侧。'
          : period === 'night'
            ? '露台夜风很轻，抬头能看见夜空，楼下合院透着暖黄微光。'
            : '半露天花房露台视野开阔，微风拂过旁边的绿植盆栽。'
      break
    case 'living.bay':
      detail =
        ctx.weather === 'rain'
          ? '南窗斜顶玻璃上挂着细碎雨珠，矮几上的热茶正袅袅冒着白气。'
          : period === 'night'
            ? '窗外夜色安静，飘窗壁灯映着软垫，矮几上的热茶正冒着白气。'
            : '南向斜顶玻璃透进敞亮天光，矮几上刚泡好的热茶正冒着白气。'
      break
    case 'living.sofa':
      detail =
        period === 'night' || period === 'dusk'
          ? '客厅落地暖灯亮着，旁边的黑胶唱机缓缓转了起来。'
          : '阳光从落地窗照进木地板，旁边的黑胶唱机轻轻转了起来。'
      break
    case 'kitchen.counter':
      detail = '岛台灯亮着，灶上的小锅已经热起来，正往上冒着暖融融的白气。'
      break
    case 'kitchen.table':
      detail = '木餐桌擦得干干净净，旁边能望见客厅与院子的光影。'
      break
    case 'study.read':
      detail =
        period === 'night' || period === 'dusk'
          ? '二楼书房很安静，阅读椅旁的落地灯亮着柔和的暖黄光。'
          : '书房木格窗透进安静的天光，身旁就是整面木书架和落地阅读灯。'
      if (ctx.studyNote) detail += `（桌边留痕：${ctx.studyNote}）`
      break
    case 'study.desk':
      detail =
        ctx.weather === 'rain'
          ? '书桌上的笔记本屏幕已经亮起，抬头就能透过北窗看见外面的雨丝。'
          : '靠窗书桌上的笔记本屏幕已经亮起，桌面整洁安静。'
      if (ctx.studyNote) detail += `（桌边留痕：${ctx.studyNote}）`
      break
    case 'bedroom.bed':
      detail = ctx.sleepingInBed
        ? '松软的被子已经拉好，卧室壁灯调成了柔和的暗光。'
        : '床上铺着浅绿色的被子。'
      break
    case 'bath.sink':
      detail = '水磨石洗手台前亮着柔和的镜前灯。'
      break
    case 'entry.door':
      detail = '坡顶玄关门口安静整洁，门外连着院子小径。'
      break
    default:
      if (ctx.activity) detail = `正在：${shortActivityText(ctx.activity, 24)}。`
      break
  }

  const extras: string[] = []
  if (ctx.outfitChanged) extras.push(`已换上「${outfitLabel}」。`)
  if (ctx.said) extras.push(`屋里冒出了短暂气泡：「${shortActivityText(ctx.said, 28)}」（仅 3D 场景可见，未进入对话记录）。`)
  if (ctx.wardrobeList) extras.push(`衣橱现有：${ctx.wardrobeList}。`)
  return [head, detail, ...extras].filter(Boolean).join('')
}

/**
 * 第二层反馈：变天落雨或久待入夜亮灯时拼出的一行静默搭车微感（≤50 字）。
 */
export function buildAmbientTransitionLine(
  kind: 'rain-start' | 'dusk-lamps',
  spot: string,
  weatherDesc?: string,
  sceneLabel?: string,
): string {
  if (sceneLabel) return kind === 'rain-start'
    ? `[house] ${sceneLabel}下起了雨${weatherDesc ? `（${weatherDesc}）` : ''}。`
    : `[house] ${sceneLabel}天色暗了下来，灯光已亮起。`
  const room = SPOT_ROOM[spot] ?? 'living'
  const roomName = ROOM_LABELS[room] ?? '屋里'
  const wx = weatherDesc?.trim() ? `（${weatherDesc.trim()}）` : ''

  if (kind === 'rain-start') {
    if (room === 'terrace') {
      return `[house] 外面下起雨了${wx}，微凉的雨丝飘进了二楼花房露台。`
    }
    if (room === 'courtyard') {
      return `[house] 院子里下起雨了${wx}，雨水落在池面上起了细密涟漪。`
    }
    return `[house] 窗外下起雨了${wx}，能听见院子屋檐滴水的声音。`
  }

  return `[house] 窗外天色暗下来了，${roomName}的暖黄灯光已经亮起。`
}

/**
 * 按房间清晰排版场景内的点位格局（去冗余重复前缀，重名时附 ID 消歧）。
 */
export function formatSceneLayout(scene: SceneManifest): string {
  const shortLabel = (label: string): string => {
    const idx = label.indexOf('·')
    return idx >= 0 && label.slice(idx + 1).trim().length >= 2 ? label.slice(idx + 1).trim() : label
  }
  const counts = new Map<string, number>()
  for (const s of scene.spots) {
    const k = shortLabel(s.label)
    counts.set(k, (counts.get(k) ?? 0) + 1)
  }
  const fmtSpot = (s: SceneManifest['spots'][number]) => {
    const k = shortLabel(s.label)
    return (counts.get(k) ?? 0) > 1 ? `${s.label} (${s.id})` : k
  }

  if (!scene.rooms?.length) {
    return `点位：${scene.spots.map(s => `${s.label} (${s.id})`).join('、')}。`
  }

  const assigned = new Set<string>()
  const lines: string[] = []
  for (const room of scene.rooms) {
    const roomSpots = scene.spots.filter(s => s.room === room.id)
    if (!roomSpots.length) continue
    for (const s of roomSpots) assigned.add(s.id)
    lines.push(`- ${sceneName(room.name)}：${roomSpots.map(fmtSpot).join('、')}`)
  }
  const rest = scene.spots.filter(s => !assigned.has(s.id))
  if (rest.length) {
    lines.push(`- 其他点位：${rest.map(fmtSpot).join('、')}`)
  }
  return `当前场景格局（${sceneName(scene.name)}）：\n${lines.join('\n')}`
}

/**
 * 按大世界片区分组列出可用场景与一句话简介；无大世界元数据时优雅回退简洁列表。
 */
export function formatWorldCatalog(
  scenes: readonly SceneManifest[],
  meta: WorldMeta | null,
  placements: ReadonlyMap<string, SceneWorldPlacement>,
): string {
  if (!scenes.length) return '可用场景：无。'
  if (!meta) {
    return `可用场景：${scenes.map(s => `${sceneName(s.name)} (${s.id})${s.about ? `：${s.about}` : ''}`).join('；')}。`
  }

  const worldTitle = sceneName(meta.name)
  const lines: string[] = [
    `${worldTitle}可用场景（共 ${scenes.length} 处）${meta.about ? `：${meta.about}` : '：'}`,
  ]
  const used = new Set<string>()

  for (const region of meta.regions) {
    const group = scenes.filter(s => placements.get(s.id)?.regionId === region.id)
    if (!group.length) continue
    for (const s of group) used.add(s.id)

    const ferry = meta.transits.find(t => t.mode === 'ferry' && t.between.includes(region.landGroup) && t.between[0] !== region.landGroup)
    let transitNote = ''
    if (ferry) {
      const vessel = ferry.vesselPlot ? scenes.find(s => placements.get(s.id)?.plot === ferry.vesselPlot) : undefined
      const vesselName = vessel ? sceneName(vessel.name) : (ferry.defaultVesselName ?? '渡轮')
      transitNote = `（隔湾离岛，乘${vesselName}往返）`
    }

    const items = group.map(s => {
      const p = placements.get(s.id)
      const loc = p?.districtName ? `，${p.districtName}` : ''
      const brief = s.about ? ` — ${s.about.replace(/[。.]$/u, '')}` : ''
      return `${sceneName(s.name)} (${s.id}${loc})${brief}`
    })
    lines.push(`- ${sceneName(region.name)}${transitNote}：${items.join('；')}`)
  }

  const other = scenes.filter(s => !used.has(s.id))
  if (other.length) {
    lines.push(`- ${meta.regions.length ? '其他已摆放场景' : '场景'}：${other.map(s => `${sceneName(s.name)} (${s.id})${s.about ? ` — ${s.about.replace(/[。.]$/u, '')}` : ''}`).join('；')}`)
  }
  return lines.join('\n')
}

export function formatScenePeek(
  scene: SceneManifest,
  meta: WorldMeta | null,
  placements: ReadonlyMap<string, SceneWorldPlacement>,
): string {
  const p = placements.get(scene.id)
  const locBits = p?.plot ? [meta ? sceneName(meta.name) : '', p.regionName, p.districtName].filter(Boolean) : []
  const header = `场景概览：${sceneName(scene.name)} (${scene.id})${locBits.length ? `，位于${locBits.join('·')}` : ''}。`
  const parts = [
    header,
    scene.about ? ensureSentenceEnd(scene.about) : '',
    formatSceneLayout(scene),
  ].filter(Boolean)
  return parts.join('\n')
}

export function buildSessionLocationBrief(opts: {
  scene?: SceneManifest
  worldSpace?: SceneManifest | null
  spot: string
  outfitLabel: string
  weatherDesc?: string
  weather?: 'clear' | 'rain'
  meta: WorldMeta | null
  placements: ReadonlyMap<string, SceneWorldPlacement>
}): string {
  if (!opts.scene && opts.worldSpace) {
    const spotLabel = opts.worldSpace.spots.find(s => s.id === opts.spot)?.label ?? opts.spot
    const wx = opts.weather ? (opts.weatherDesc?.trim() || (opts.weather === 'rain' ? '微雨' : '晴')) : ''
    const bits = [`穿着${opts.outfitLabel}`, wx ? `窗外${wx}` : ''].filter(Boolean).join('，')
    return `[house] 此刻你在${sceneName(opts.worldSpace.name)}${spotLabel ? `（${spotLabel}）` : ''}，${bits}。`
  }
  if (!opts.scene) return '[house] 此刻你在' + (opts.meta ? sceneName(opts.meta.name) : '当前世界') + '的户外广场，穿着' + opts.outfitLabel + '。'
  const worldTitle = opts.meta && opts.placements.get(opts.scene.id)?.plot ? `${sceneName(opts.meta.name)}·` : ''
  const spotLabel = opts.scene.spots.find(s => s.id === opts.spot)?.label ?? opts.spot
  const wx = opts.scene.capabilities.weather.includes('rain')
    ? (opts.weatherDesc?.trim() || (opts.weather === 'rain' ? '微雨' : '晴'))
    : ''
  const bits = [`穿着${opts.outfitLabel}`, wx ? `窗外${wx}` : ''].filter(Boolean).join('，')
  return `[house] 此刻你在${worldTitle}${sceneName(opts.scene.name)}（${spotLabel}），${bits}。`
}

export function buildCatalogChangeBrief(opts: {
  scenes: readonly SceneManifest[]
  added: readonly SceneManifest[]
  removedIds: readonly string[]
  meta: WorldMeta | null
}): string {
  const worldTitle = opts.meta ? sceneName(opts.meta.name) : '雨的世界'
  const details: string[] = []
  if (opts.added.length) {
    details.push(`新增：${opts.added.map(s => sceneName(s.name)).join('、')}`)
  }
  if (opts.removedIds.length) {
    details.push(`移除 ${opts.removedIds.length} 处`)
  }
  const suffix = details.length ? `（${details.join('；')}）` : ''
  return `[house] ${worldTitle}现在共有 ${opts.scenes.length} 处场景${suffix}。`
}

export function buildExternalSwitchBrief(opts: {
  scene?: SceneManifest
  worldSpace?: SceneManifest | null
  spot: string
  meta: WorldMeta | null
  worldChanged?: boolean
}): string {
  if (!opts.scene && opts.worldSpace) {
    const spotLabel = opts.worldSpace.spots.find(s => s.id === opts.spot)?.label ?? opts.spot
    return `[house] ${opts.worldChanged ? '当前世界已切换，位置在' : '当前位置已切换至'}${sceneName(opts.worldSpace.name)}${spotLabel ? `（${spotLabel}）` : ''}。`
  }
  if (!opts.scene) {
    return `[house] ${opts.worldChanged ? '当前世界已切换，位置在' : '当前位置已切换至'}${opts.meta ? sceneName(opts.meta.name) : '当前世界'}的户外广场。`
  }
  const worldTitle = opts.meta ? `${sceneName(opts.meta.name)}·` : ''
  const spotLabel = opts.scene.spots.find(s => s.id === opts.spot)?.label ?? opts.spot
  return `[house] ${opts.worldChanged ? '当前世界已切换，位置在' : '当前场景已切换至'}${worldTitle}${sceneName(opts.scene.name)}（${spotLabel}）。`
}
