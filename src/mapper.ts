/**
 * 小屋点位映射、桌宠动作及台词同步。
 * 不接触文件系统与网络，便于确定性单测。
 */
import type { SceneManifest } from './scene-registry.ts'
import { resolveFigureSelection, type InstalledFigurePack, type OutfitSelection } from './figures.ts'

export const SPOT_ROOM: Readonly<Record<string, string>> = {
  'living.sofa': 'living',
  'living.bay': 'living',
  'living.center': 'living',
  'courtyard.deck': 'courtyard',
  'kitchen.counter': 'kitchen',
  'kitchen.table': 'kitchen',
  'kitchen.center': 'kitchen',
  'stairs': 'stairs',
  'bath.sink': 'bath',
  'entry.door': 'entry',
  'study.read': 'study',
  'study.desk': 'study',
  'study.center': 'study',
  'hall': 'hall',
  'bedroom.bed': 'bedroom',
  'bedroom.center': 'bedroom',
  'bedroom.side': 'bedroom',
  'terrace.lounge': 'terrace',
  'terrace.swing': 'terrace',
  'terrace.center': 'terrace',
}

export const ROOM_LABELS: Readonly<Record<string, string>> = {
  living: '一层·客厅',
  courtyard: '一层·合院水景',
  kitchen: '一层·厨房餐厅',
  stairs: '一层·景观梯',
  bath: '一层·卫生间',
  entry: '一层·玄关',
  study: '二层·书房',
  hall: '二层·挑空廊厅',
  bedroom: '二层·卧室',
  terrace: '二层·花房露台',
}

export const OUTFIT_OPTIONS = [
  { value: 'moon_sprite', label: '月牙魅魔（2头身弹簧分件）' },
  { value: 'whale_pet', label: '大肥鱼桌宠' },
  { value: 'coo_pet', label: 'Coo 团子' },
  { value: 'sweater', label: '米白毛衣 Q' },
  { value: 'halo', label: '蓝衣光环 Q' },
  { value: 'devil_og', label: '银发原款 Q' },
  { value: 'devil', label: '银发洋装 Q' },
  { value: 'devil_l2d', label: '原版银发 Live2D' },
  { value: 'matcha', label: '抹茶背带 Q' },
  { value: 'sailor', label: '海盐水手 Q' },
  { value: 'cardigan', label: '学院开衫 Q' },
  { value: 'pajama', label: '云朵睡衣 Q' },
] as const

type OutfitId = (typeof OUTFIT_OPTIONS)[number]['value']

export function isValidOutfit(
  id: unknown,
  dynamicFigures?: readonly InstalledFigurePack[],
): id is OutfitId | string {
  if (typeof id !== 'string') return false
  return resolveFigureSelection(id, dynamicFigures) !== null
}

/** 桌宠圆括号声音标记（仅用于 TTS 发声，气泡里自动隐去）。 */
const SOUND_TAGS_RE =
  /[（(]\s*(?:chuckle|laughs|laugh|sighs|sigh|breath|gasps|gasp|sniffs|sniff|emm|humming|hum|cough|yawn)\s*[)）]/giu

const ACTION_WORD_MAP: Readonly<Record<string, string>> = {
  happy: 'happy', '开心': 'happy', '高兴': 'happy', '笑': 'happy', '大笑': 'happy',
  love: 'love', '喜欢': 'love', '爱心': 'love', '比心': 'love',
  shy: 'shy', '害羞': 'shy', '脸红': 'shy',
  wink: 'wink', '眨眼': 'wink',
  smug: 'smug', '得意': 'smug', '骄傲': 'smug',
  surprised: 'surprised', '惊讶': 'surprised', '吃惊': 'surprised', '吓一跳': 'surprised',
  angry: 'angry', '生气': 'angry', '气鼓鼓': 'angry', '叉腰': 'angry',
  pout: 'angry', '鼓嘴': 'angry',
  sad: 'sad', '难过': 'sad', '委屈': 'sad', '失落': 'sad',
  cry: 'cry', '大哭': 'cry', '哭': 'cry', '流泪': 'cry',
  confused: 'confused', '疑惑': 'confused', '歪头': 'confused', '发懵': 'confused',
  thinking: 'confused', '思考': 'confused', '想事情': 'confused',
  dizzy: 'dizzy', '晕': 'dizzy', '晕乎': 'dizzy', '转圈': 'dizzy',
  sleepy: 'sleepy', '困': 'sleepy', '犯困': 'sleepy', '打哈欠': 'sleepy',
  sleep: 'sleep', '睡': 'sleep', '睡觉': 'sleep', '睡着': 'sleep', '睡下': 'sleep', '入睡': 'sleep', '入眠': 'sleep', '打盹': 'sleep', '打瞌睡': 'sleep', '午睡': 'sleep', '小睡': 'sleep', '眯一会': 'sleep', '眯一会儿': 'sleep', nap: 'sleep', doze: 'sleep',
  stand: 'stand', '站起': 'stand', '站起来': 'stand', '站好': 'stand', '起身': 'stand', '起来': 'stand',
  wake: 'wake', '醒来': 'wake', '睡醒': 'wake', '醒了': 'wake', '醒': 'wake',
  sit: 'sit', '坐下': 'sit', '坐好': 'sit',
  look: 'look', '张望': 'look', '四处看': 'look',
  walk: 'walk', '走': 'walk', '散步': 'walk',
  run: 'run', '跑': 'run', '冲刺': 'run',
  hop: 'hop', '小跳': 'hop',
  flap: 'flap', '扑腾': 'flap',
  wave: 'wave', '挥手': 'wave', '招手': 'wave',
  bow: 'bow', '鞠躬': 'bow', '点头致意': 'bow',
  nod: 'nod', '点头': 'nod',
  shake: 'shake', '摇头': 'shake',
  jump: 'jump', '跳': 'jump', '跳跃': 'jump', '蹦': 'jump', '开心跳': 'jump',
  dance: 'dance', '跳舞': 'dance', '摇摆': 'dance',
}

/** 桌宠本体在 `body.js` 中会结束 sleep/sit 并切到清醒或移动状态的动作词。 */
export const DESKTOP_WAKING_MOTIONS: ReadonlySet<string> = new Set([
  'stand', 'wake', 'walk', 'run', 'jump', 'hop', 'look', 'dizzy', 'flap', 'dance',
])

export type DesktopPostureSignal = 'sleep' | 'sit' | 'wake'

export function normalizePetAction(raw: string): string | null {
  const key = raw.trim().toLowerCase()
  if (!key) return null
  return ACTION_WORD_MAP[key] ?? ACTION_WORD_MAP[raw.trim()] ?? null
}

/** 从动作词列表中取最后一个会改变持续姿态（睡/坐/醒）的信号；纯表情或原地挥手/点头返回 null。 */
export function extractPostureFromActions(actions: readonly string[]): DesktopPostureSignal | null {
  for (let i = actions.length - 1; i >= 0; i--) {
    const word = normalizePetAction(actions[i] ?? '')
    if (!word) continue
    if (word === 'sleep') return 'sleep'
    if (word === 'sit') return 'sit'
    if (DESKTOP_WAKING_MOTIONS.has(word)) return 'wake'
  }
  return null
}

/** 从桌宠 `pet_say` 台词里的 `【…】` / `<…>` 动作标记中提取最后的持续姿态变化（如 `【睡觉】` / `【站起】`）。 */
export function extractScriptPosture(rawScript: string): DesktopPostureSignal | null {
  if (typeof rawScript !== 'string' || !rawScript.trim()) return null
  const normalized = rawScript.replace(/＜([^＞\n]{1,40})＞/gu, '<$1>')
  const tokens: string[] = []
  const re = /【([^】\n]{1,48})】|<([^<>\n]{1,48})>/gu
  let match: RegExpExecArray | null
  while ((match = re.exec(normalized))) {
    const inner = match[1] ?? match[2] ?? ''
    for (const part of inner.split(/[,，、\s]+/u)) {
      if (part.trim()) tokens.push(part.trim())
    }
  }
  return extractPostureFromActions(tokens)
}

/**
 * 清洗并归一桌宠 `pet_say` 台词以直接喂给微缩屋前端 `say(script)`：
 * 1) 剥离 `(chuckle)` / `(sighs)` 等纯语音呼吸词；
 * 2) 将全角 `＜…＞` 转为 `<…>`；
 * 3) 将多词组合如 `【开心, 挥手】` 拆为前端原生可逐词触发的 `【开心】<挥手>`，`<眨眼, 害羞>` 拆为 `<眨眼><害羞>`。
 */
export function cleanPetSayScript(rawScript: string): string {
  if (typeof rawScript !== 'string') return ''
  let s = rawScript.replace(SOUND_TAGS_RE, '')
  s = s.replace(/＜([^＞\n]{1,40})＞/gu, '<$1>')

  s = s.replace(/【([^】\n]{1,48})】/gu, (_m, inner: string) => {
    const words = inner
      .split(/[,，、\s]+/u)
      .map((w) => normalizePetAction(w) ?? w.trim())
      .filter(Boolean)
    if (!words.length) return ''
    const [first, ...rest] = words
    return `【${first}】` + rest.map((w) => `<${w}>`).join('')
  })

  s = s.replace(/<([^<>\n]{1,48})>/gu, (_m, inner: string) => {
    const words = inner
      .split(/[,，、\s]+/u)
      .map((w) => normalizePetAction(w) ?? w.trim())
      .filter(Boolean)
    return words.map((w) => `<${w}>`).join('')
  })

  return s.replace(/[ \t]{2,}/g, ' ').trim()
}

export function shortActivityText(raw: string, maxChars = 22): string {
  const clean = raw.replace(/\s+/g, ' ').trim()
  const chars = Array.from(clean)
  if (chars.length <= maxChars) return clean
  return chars.slice(0, maxChars - 1).join('') + '…'
}

export type BedPose = 'sit' | 'lie' | 'sleep'

interface ActivityLocation {
  spot?: string
  bedPose?: BedPose
}

const ROOM_PLACES = [
  ['living.center', /^(?:客厅|起居室)/u],
  ['study.center', /^(?:书房)/u],
  ['kitchen.center', /^(?:厨房|餐厅)/u],
  ['bedroom.center', /^(?:卧室)/u],
  ['terrace.center', /^(?:花房露台|露台|阳台|花房)/u],
  ['courtyard.deck', /^(?:院子|庭院|合院水景|合院|水院)/u],
  ['bath.sink', /^(?:卫生间|浴室)/u],
  ['entry.door', /^(?:玄关)/u],
  ['hall', /^(?:廊厅)/u],
  ['stairs', /^(?:楼梯)/u],
] as const

const FURNITURE_PLACES = [
  ['living.bay', /^(?:南窗阳光茶席|阳光茶席|斜顶茶席|茶席|飘窗|榻榻米)/u],
  ['living.sofa', /^(?:宽沙发|沙发)/u],
  ['study.read', /^(?:阅读椅|看书椅)/u],
  ['study.desk', /^(?:靠窗书桌|书桌|写字台)/u],
  ['kitchen.counter', /^(?:岛台料理台|料理台|岛台|灶台)/u],
  ['kitchen.table', /^(?:木餐桌|餐桌|饭桌)/u],
  ['bedroom.side', /^(?:床边|床旁|床前|床尾)/u],
  ['bedroom.bed', /^(?:双人床|大床|床上|床(?=里|了|$)|被窝)/u],
  ['terrace.swing', /^(?:藤编吊椅|吊椅|秋千)/u],
  ['terrace.lounge', /^(?:木躺椅|躺椅)/u],
  ['courtyard.deck', /^(?:红枫缘侧木廊|缘侧木廊|缘侧|木栈道)/u],
  ['bath.sink', /^(?:洗手台|洗漱台)/u],
  ['entry.door', /^(?:入户玄关|大门口)/u],
] as const

const HOUSE_PREFIX = /^(?:(?:小家|小屋|家里|屋里|屋内|三维|一层|二层|一楼|二楼|楼上|楼下)(?:的|里)?\s*)+/u
const TIME_PREFIX = /^(?:(?:现在|此刻|这会儿|目前|眼下|随后|然后|已经|已|还|仍然|仍|正)\s*)+/u
const RECENT_ARRIVAL = /^(?:刚刚|刚)\s*(?=回到|来到|到了|上(?:了)?床|(?:钻|缩|躺)进)/u
const LOCATIVE = /^(?:(坐|躺|站|靠|倚|窝|缩|待|蹲|趴|泡)?在|(?:回|来|走|挪|换)到(?:了)?|到了)\s*/u
const NON_LOCATION_TAIL = /^(?:的|照片|图片|截图|故事|视频|画|贴图|模型|介绍|外|外面|外头|门外|门口外|对面|附近|旁边|旁|边上|以外|走出来|出来了|离开了|还是|或者|或是)/u
const BED_ENTRY = /^(?:(?:回(?:到)?卧室|在卧室)(?:里)?\s*)?(?:上(?:了)?床(?!单|头|垫|前|后)|(?:钻|缩|躺)进(?:了)?(?:被窝|暖被))/u
const BED_SLEEP = /^(?:盖(?:好|上)(?:了)?被子\s*)?(?:睡下|睡着|睡熟|入睡|入眠|相拥(?:入睡|入眠)|在睡觉|睡觉了|睡觉|睡一觉|睡一会儿?|补一觉|眯一觉|打盹|打瞌睡|小睡|午睡)(?!前|之前|以后)/u
const BED_SLEEP_EXCLUSION = /(?:不想睡|没睡|睡不着|睡醒|醒了|准备.{0,8}睡|打算.{0,8}睡|想要?.{0,8}睡|要去.{0,8}睡|去睡|催.{0,3}睡|守着.{0,3}睡|等.{0,3}睡|他.{0,6}睡|她.{0,6}睡|睡(?:觉)?前)/u
const BED_SLEEP_INLINE = /(?:睡着|睡下|睡熟|入睡|入眠|在睡觉|睡觉了|睡觉|床上睡|被窝里睡|被子里睡|睡一觉|睡一会儿?|补一觉|眯一觉|打盹|打瞌睡|小睡|午睡)(?!前|之前|以后)/u

interface NamedPlace {
  spot: string
  rest: string
  roomOnly: boolean
}

function matchPlace(text: string, places: ReadonlyArray<readonly [string, RegExp]>) {
  for (const [spot, pattern] of places) {
    const matched = pattern.exec(text)
    if (matched) return { spot, rest: text.slice(matched[0].length).trimStart() }
  }
  return null
}

function namedPlace(text: string): NamedPlace | null {
  const name = text.replace(HOUSE_PREFIX, '')
  const room = matchPlace(name, ROOM_PLACES)
  if (room) {
    const furniture = matchPlace(room.rest.replace(/^(?:的|里(?:的)?)\s*/u, ''), FURNITURE_PLACES)
    if (furniture && SPOT_ROOM[furniture.spot] === SPOT_ROOM[room.spot]) {
      return { ...furniture, roomOnly: false }
    }
    return { ...room, roomOnly: true }
  }
  const furniture = matchPlace(name, FURNITURE_PLACES)
  return furniture ? { ...furniture, roomOnly: false } : null
}

function placeSpot(place: NamedPlace, currentSpot?: string): string {
  if (place.roomOnly && currentSpot && SPOT_ROOM[currentSpot] === SPOT_ROOM[place.spot]) {
    return currentSpot
  }
  return place.spot
}

export function resolveNamedHousePlace(text: string, currentSpot?: string): string | null {
  const place = namedPlace(text)
  return place && /^(?:里|内|上)?$/u.test(place.rest) ? placeSpot(place, currentSpot) : null
}

/** 位置证据来自她自己的当前分句。活动动词、他人的位置及未来打算只留在活动文本里。 */
export function mapActivityLocation(text: string, currentSpot?: string): ActivityLocation {
  const clauses = text
    .replace(/“[^”]*”|「[^」]*」|『[^』]*』|《[^》]*》|"[^"]*"/gu, ' ')
    .split(/[，,。；;！？!？?\n]+/u)
  let spot: string | undefined
  let bedPose: BedPose | undefined

  for (const raw of clauses) {
    let clause = raw.trim().replace(TIME_PREFIX, '').replace(/^我(?:自己)?\s*/u, '')
      .replace(TIME_PREFIX, '').replace(RECENT_ARRIVAL, '')
    const origin = clause.startsWith('从') ? namedPlace(clause.slice(1)) : null
    if (origin) {
      clause = origin.rest.replace(/^(?:里|内|上)?\s*(?:(?:走出来|出来)(?:了)?)?\s*/u, '')
        .replace(TIME_PREFIX, '')
    }
    const locative = LOCATIVE.exec(clause)
    const place = locative ? namedPlace(clause.slice(locative[0].length)) : null
    const bedEntry = BED_ENTRY.exec(clause)
    let words = clause
    const afterPlace = place?.rest.replace(/^(?:上|里|内)\s*/u, '') ?? ''
    const placeIsCurrent = place !== null && !NON_LOCATION_TAIL.test(afterPlace)
    if (bedEntry) {
      spot = 'bedroom.bed'
      bedPose = 'lie'
      words = clause.slice(bedEntry[0].length).replace(/^(?:里|了)\s*/u, '')
    } else if (place && placeIsCurrent) {
      spot = placeSpot(place, spot ?? currentSpot)
      if (!place.roomOnly) bedPose = undefined
      words = afterPlace
    }

    // 睡眠字样本身不会提供房间。
    if ((spot ?? currentSpot) !== 'bedroom.bed') continue
    if (BED_SLEEP.test(words)) bedPose = 'sleep'
    else if ((placeIsCurrent && locative?.[1] === '躺') || /^(?:躺着|躺下|躺好|躺了下来|趴着)/u.test(words)) bedPose = 'lie'
    else if ((placeIsCurrent && locative?.[1] === '坐') || /^(?:坐着|坐起|坐了起来|醒了|睡醒了|不想睡)/u.test(words)) bedPose = 'sit'
  }

  return { spot, bedPose: (spot ?? currentSpot) === 'bedroom.bed' ? bedPose : undefined }
}

/**
 * 从书房读写工具参数中仅提取文件名/书名做一枚轻量“桌面书签”（绝不读取任何文件正文）。
 */
export function sceneRoomName(scene: SceneManifest, roomId: string): string {
  const name = scene.rooms?.find(room => room.id === roomId)?.name
  return (typeof name === 'string' ? name : name?.zh || name?.en) ?? roomId
}

const STUDY_SPOT_RE = /书桌|书案|写字桌|阅览桌|阅读桌|阅读椅|书房|书斋|书阁|desk|study/iu

export function supportsStudyNote(scene: SceneManifest | undefined): boolean {
  if (!scene) return false
  if (typeof scene.capabilities.studyNote === 'boolean') return scene.capabilities.studyNote
  if (scene.id === 'courtyard') return true
  return scene.spots.some(
    spot => spot.action === 'desk'
      || STUDY_SPOT_RE.test(spot.id)
      || STUDY_SPOT_RE.test(spot.label)
      || (spot.aliases?.some(alias => STUDY_SPOT_RE.test(alias)) ?? false),
  )
}

function sceneFullNames(scene: SceneManifest): string[] {
  const out: string[] = [scene.id]
  if (typeof scene.name === 'string') {
    if (scene.name.trim()) out.push(scene.name.trim())
  } else {
    if (scene.name.zh?.trim()) out.push(scene.name.zh.trim())
    if (scene.name.en?.trim()) out.push(scene.name.en.trim())
  }
  return out
}

function compactName(s: string): string {
  return s.toLowerCase().replace(/[\s·・\-_]+/gu, '')
}

function buildUniqueSceneAliases(scenes: readonly SceneManifest[]): Array<{ label: string; scene: SceneManifest }> {
  const counts = new Map<string, Set<string>>()
  const candidates: Array<{ label: string; key: string; scene: SceneManifest }> = []

  const add = (label: string, scene: SceneManifest) => {
    const clean = label.trim()
    if (clean.length < 2) return
    const key = compactName(clean)
    if (key.length < 2) return
    candidates.push({ label: clean, key, scene })
    const set = counts.get(key) ?? new Set<string>()
    set.add(scene.id)
    counts.set(key, set)
  }

  for (const scene of scenes) {
    for (const full of sceneFullNames(scene)) {
      add(full, scene)
      const parts = full.split(/[·・]/u).map(p => p.trim()).filter(p => p.length >= 3)
      if (parts.length >= 2) {
        for (const part of parts) add(part, scene)
      }
    }
  }

  const seen = new Set<string>()
  return candidates
    .filter(item => {
      if ((counts.get(item.key)?.size ?? 0) !== 1) return false
      const dedup = `${item.scene.id}:${item.key}`
      if (seen.has(dedup)) return false
      seen.add(dedup)
      return true
    })
    .sort((a, b) => b.label.length - a.label.length)
}

export function resolveSceneByQuery(scenes: readonly SceneManifest[], raw: string): SceneManifest | undefined {
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  const lower = trimmed.toLowerCase()
  const exact = scenes.find(s => s.id === trimmed || s.id.toLowerCase() === lower
    || sceneFullNames(s).some(n => n.toLowerCase() === lower))
  if (exact) return exact

  const compact = compactName(trimmed)
  if (!compact) return undefined
  const compactHits = scenes.filter(s => sceneFullNames(s).some(n => compactName(n) === compact))
  if (compactHits.length === 1) return compactHits[0]

  const aliases = buildUniqueSceneAliases(scenes)
  const aliasHit = aliases.find(a => a.label.toLowerCase() === lower || compactName(a.label) === compact)
  if (aliasHit) return aliasHit.scene

  if (compact.length >= 2) {
    const subHits = scenes.filter(s => sceneFullNames(s).some(n => compactName(n).includes(compact)))
    if (subHits.length === 1) return subHits[0]
  }
  return undefined
}

function scenePlaces(scene: SceneManifest, currentSpot?: string): [string, string][] {
  const spots: [string, string][] = scene.spots.flatMap(spot => {
    const labels = [spot.id, spot.label, ...(spot.aliases ?? [])]
    const dot = spot.label.indexOf('·')
    if (dot >= 0 && spot.label.slice(dot + 1).trim().length >= 2) {
      labels.push(spot.label.slice(dot + 1).trim())
    }
    return labels.map(label => [label, spot.id] as [string, string])
  })
  for (const room of scene.rooms ?? []) {
    const roomSpots = scene.spots.filter(spot => spot.room === room.id)
    const spot = roomSpots.find(s => s.id === currentSpot)?.id ?? room.defaultSpot ?? roomSpots[0]?.id
    if (spot) {
      const names = typeof room.name === 'string' ? [room.name] : [room.name.zh, room.name.en]
      for (const label of [room.id, ...names, ...(room.aliases ?? [])]) {
        if (!label) continue
        spots.push([label, spot])
        const stripped = label.replace(/^(?:\d+F|一层|二层|三层|四层|五层)\s*[·・\s]+/iu, '').trim()
        if (stripped && stripped !== label && stripped.length >= 2) spots.push([stripped, spot])
      }
    }
  }
  return spots
}

export function resolveSceneTarget(scene: SceneManifest, input: string, currentSpot?: string): string | null {
  const key = input.trim().toLowerCase().replace(/^(?:回到|去|到|回)\s*/u, '').replace(/^的\s*/u, '')
  if (!key) return null
  const places = scenePlaces(scene, currentSpot)
  const exact = places.find(([label]) => label.toLowerCase() === key)
  if (exact) return exact[1]

  const compactKey = compactName(key)
  if (compactKey.length < 2) return null
  const compactExact = places.filter(([label]) => compactName(label) === compactKey)
  const compactSpotIds = new Set(compactExact.map(([, id]) => id))
  if (compactSpotIds.size === 1) return compactExact[0]![1]

  const partial = places.filter(([label]) => compactName(label).includes(compactKey))
  const partialSpotIds = new Set(partial.map(([, id]) => id))
  if (partialSpotIds.size === 1) return partial[0]![1]

  return null
}

export function supportsBedPose(scene: SceneManifest | undefined, spot: string): boolean {
  if (!scene?.capabilities.bedPose) return false
  return scene.id === 'courtyard' ? spot === 'bedroom.bed' : scene.spots.some(s => s.id === spot && s.pose === 'lie')
}

export function mapSceneActivity(scene: SceneManifest, text: string, currentSpot?: string): ActivityLocation {
  if (scene.id === 'courtyard') return mapActivityLocation(text, currentSpot)
  const places = scenePlaces(scene, currentSpot).sort((a, b) => b[0].length - a[0].length)
  const clauses = text.replace(/“[^”]*”|「[^」]*」|『[^』]*』|《[^》]*》|"[^"]*"/gu, ' ').split(/[，,。；;！？!?\n]+/u)
  let spot: string | undefined
  let bedPose: BedPose | undefined
  for (const raw of clauses) {
    const clause = raw.trim().replace(TIME_PREFIX, '').replace(/^我(?:自己)?\s*/u, '')
      .replace(TIME_PREFIX, '').replace(RECENT_ARRIVAL, '')
    const locative = LOCATIVE.exec(clause)
    const rawAfter = locative ? clause.slice(locative[0].length) : ''
    const after = rawAfter.replace(/^(?:(?:一层|二层|三层|四层|五层|\d+F)(?:的)?\s*)/iu, '')
    const place = places.find(([label]) => rawAfter.toLowerCase().startsWith(label.toLowerCase()))
      ?? places.find(([label]) => after.toLowerCase().startsWith(label.toLowerCase()))
    const matchedBase = place && rawAfter.toLowerCase().startsWith(place[0].toLowerCase()) ? rawAfter : after
    const rest = place ? matchedBase.slice(place[0].length).replace(/^(?:里|内|上)\s*/u, '') : clause
    if (place && NON_LOCATION_TAIL.test(rest)) continue
    if (place) { spot = place[1]; bedPose = undefined }
    const activeSpot = spot ?? currentSpot
    if (!activeSpot || !supportsBedPose(scene, activeSpot)) continue
    if (BED_SLEEP.test(rest) || (!BED_SLEEP_EXCLUSION.test(clause) && BED_SLEEP_INLINE.test(rest))) bedPose = 'sleep'
    else if (locative?.[1] === '躺' || /^(?:躺着|躺下)/u.test(rest)) bedPose = 'lie'
    else if (locative?.[1] === '坐' || /^(?:坐着|坐起|睡醒|醒了)/u.test(rest)) bedPose = 'sit'
  }
  return { spot, bedPose }
}

const NON_CURRENT_CLAUSE = /^(?:想起|想起来|记得|梦见|听说|聊起|说起|说到|提到|谈到|打算|准备|计划|想要|想去|想回|想逛|改天|明天|待会|待会儿|一会儿|回头|下次|以后|昨天|前天|刚才|之前|曾经|要是|如果|假如|听说)/u
const CROSS_SCENE_LOCATIVE = /^(?:(?:坐|躺|站|靠|倚|窝|缩|待|蹲|趴)?在|(?:回|来|走|挪|换|去)到(?:了)?|到了|去了|走进(?:了)?|来到(?:了)?|回到(?:了)?)\s*/u

export interface CrossSceneActivityLocation extends ActivityLocation {
  scene?: SceneManifest
}

/**
 * 严谨跨场景活动位置解析：
 * - 仅接受当前分句里明确带现时定位词（在/到了/去了/来到/回到/走进）且无回忆、未来、否定或引用尾缀的场景专名；
 * - 若同时提到该场景内的房间/点位，一并解析并落位；未提到跨场景时回退当前场景解析。
 */
export function mapCrossSceneActivity(
  scenes: readonly SceneManifest[],
  currentScene: SceneManifest,
  text: string,
  currentSpot: string,
): CrossSceneActivityLocation {
  if (scenes.length <= 1) return mapSceneActivity(currentScene, text, currentSpot)

  const sceneAliases = buildUniqueSceneAliases(scenes)
  const clauses = text
    .replace(/“[^”]*”|「[^」]*」|『[^』]*』|《[^》]*》|"[^"]*"/gu, ' ')
    .split(/[，,。；;！？!?\n]+/u)

  let matchedScene: SceneManifest | undefined
  let matchedClauseIdx = -1
  let matchedRest = ''
  const rejectedExteriorIndices = new Set<number>()

  for (let i = 0; i < clauses.length; i++) {
    let clause = clauses[i]!.trim().replace(TIME_PREFIX, '').replace(/^我(?:自己)?\s*/u, '').replace(TIME_PREFIX, '')
    if (!clause || NON_CURRENT_CLAUSE.test(clause)) continue
    clause = clause.replace(RECENT_ARRIVAL, '')

    // 跳过“从某场景出来/离开”的起点前缀
    if (clause.startsWith('从')) {
      const originAfter = clause.slice(1)
      const originScene = sceneAliases.find(a => originAfter.toLowerCase().startsWith(a.label.toLowerCase()))
      if (originScene) {
        clause = originAfter
          .slice(originScene.label.length)
          .replace(/^(?:里|内|上)?\s*(?:(?:走出来|出来|离开|出发)(?:了)?)?\s*/u, '')
          .replace(TIME_PREFIX, '')
      }
    }

    const loc = CROSS_SCENE_LOCATIVE.exec(clause)
    if (!loc) continue
    const afterLoc = clause.slice(loc[0].length)
    const hit = sceneAliases.find(a => afterLoc.toLowerCase().startsWith(a.label.toLowerCase()))
    if (!hit) continue

    const rawRest = afterLoc.slice(hit.label.length).trimStart()
    if (/^(?:对面|附近|旁边|旁|边上|外|外面|外头|门外|门口外|以外|走出来|出来了|离开了)/u.test(rawRest)) {
      rejectedExteriorIndices.add(i)
      continue
    }
    const rest = rawRest.replace(/^(?:里|内|上|的)\s*/u, '')
    if (NON_LOCATION_TAIL.test(rest)) {
      rejectedExteriorIndices.add(i)
      continue
    }

    matchedScene = hit.scene
    matchedClauseIdx = i
    matchedRest = rest
  }

  if (!matchedScene) {
    if (rejectedExteriorIndices.size > 0) {
      const safeFallback = clauses.filter((_, idx) => !rejectedExteriorIndices.has(idx)).join('，').trim()
      return safeFallback ? mapSceneActivity(currentScene, safeFallback, currentSpot) : {}
    }
    return mapSceneActivity(currentScene, text, currentSpot)
  }

  const trailingClauses = [
    ...(matchedRest ? [`在${matchedRest}`] : []),
    ...clauses.slice(matchedClauseIdx + 1).filter((_, off) => !rejectedExteriorIndices.has(matchedClauseIdx + 1 + off)),
  ]

  const subText = trailingClauses.join('，')
  if (matchedScene.id === currentScene.id) {
    // 已在当前场景：只解析剥离场景名之后的内部点位片段，避免场景名前缀（如「街角旧书咖啡馆」的「街角」）抢占内部点位
    const withinSame = subText ? mapSceneActivity(currentScene, subText, currentSpot) : {}
    return {
      spot: withinSame.spot,
      bedPose: withinSame.bedPose,
    }
  }

  const within = subText
    ? mapSceneActivity(matchedScene, subText)
    : {}
  return {
    scene: matchedScene,
    spot: within.spot ?? matchedScene.defaultSpot,
    bedPose: within.bedPose,
  }
}

export function extractStudyBookmark(name: string, args: Record<string, unknown>): string | null {
  if (name === 'mem_notes') {
    const act = typeof args.action === 'string' ? args.action : ''
    if (act === 'list' || act === 'get') return null
    return '刚整理了随手便利贴'
  }

  const isRead = name === 'read_file'
  const isWrite = name === 'write_file' || name === 'edit_file' || name === 'replace_in_file'
  if (!isRead && !isWrite) return null

  const rawPath = typeof args.path === 'string' ? args.path.trim() : ''
  if (!rawPath) return null

  // 忽略纯系统/会话隐藏文件，只保留有生活语义的书架/笔记/文稿名
  const norm = rawPath.replace(/\\/g, '/').replace(/^.*\/workspace\//iu, '').replace(/^\/+/, '')
  if (!norm || norm.startsWith('.') || /^sessions\/\d{4}-\d{2}-\d{2}/iu.test(norm)) return null

  const segs = norm.split('/').filter(Boolean)
  const fileBase = (segs.at(-1) ?? '').replace(/\.(md|txt|json|ya?ml)$/iu, '').trim()
  if (!fileBase) return null

  let title = fileBase
  let shelfIdx = -1
  for (let i = segs.length - 1; i >= 0; i--) {
    if (/^(shelf|library|书架)$/iu.test(segs[i]!)) {
      shelfIdx = i
      break
    }
  }
  if (shelfIdx >= 0 && segs.length > shelfIdx + 2) {
    const book = segs[shelfIdx + 1]!.trim()
    if (book && book !== fileBase) {
      title = `${book} · ${fileBase}`
    }
  } else if (segs.length >= 2 && !/^(notes|self|shelf|library|书架|自己|workspace)$/iu.test(segs.at(-2)!)) {
    const parent = segs.at(-2)!.trim()
    if (parent && parent.length <= 12 && parent !== fileBase) {
      title = `${parent} · ${fileBase}`
    }
  }

  title = shortActivityText(title, 20)
  return isRead ? `刚翻过《${title}》` : `刚动笔《${title}》`
}

export function resolveDesktopFigureSelection(
  figure?: string,
  scheme?: string,
  figures?: readonly InstalledFigurePack[],
): OutfitSelection | null {
  const base = figure?.trim()
  const look = scheme?.trim()
  return resolveFigureSelection(base && look ? base + ':' + look : base || look, figures)
}

export function mapDesktopFigureToOutfit(
  figure?: string,
  scheme?: string,
  figures?: readonly InstalledFigurePack[],
): string | null {
  return resolveDesktopFigureSelection(figure, scheme, figures)?.outfit ?? null
}
