import type { EventEnvelope, EventStoreReader } from 'cortico/core/types.ts'

const DESKTOP = 'desktop-pet'
export const HOUSE_CHAT = 'house.chat'
export const CHAT_STANDALONE = '当前为独立预览模式，请先在主程序中连接伙伴后再发消息'
export const CHAT_IMAGES_MAX = 8
export const CHAT_IMAGE_MAX_BYTES = 8 * 1024 * 1024
export const CHAT_IMAGES_TOTAL_MAX_BYTES = 24 * 1024 * 1024
export const CHAT_SEND_MAX_BODY_BYTES = 34 * 1024 * 1024
export const CHAT_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
const PLACE_KEYS = ['worldId', 'worldName', 'sceneId', 'sceneName', 'spotName'] as const
const HISTORY_EVENTS_PER_SOURCE = 200
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

export type ChatPlace = Partial<Record<(typeof PLACE_KEYS)[number], string>>
export interface ChatMirrorImage { ref: string; mime: string; name?: string }
export interface ChatSendImage { bytes: Uint8Array; mime: string; name?: string }
export type ChatSend = ChatPlace & { text: string; nearResident?: boolean; via?: 'visit' | 'sandbox'; images?: ChatSendImage[] }
type Beat = { text: string; mood?: Record<string, string> }
type Ask = { askId: string; options: string[]; own: boolean }
type Answer = { askId: string; index?: number; dismissed?: true }

export interface ChatMirrorItem {
  id: number
  cursor: number
  ts: string
  role: 'user' | 'assistant' | 'system'
  via: 'visit' | 'sandbox' | 'chat' | 'bubble' | 'voice'
  text?: string
  beats?: Beat[]
  ask?: Ask
  answer?: Answer
  activity?: string[]
  place?: ChatPlace
  images?: ChatMirrorImage[]
  attachments?: number
}

const str = (value: unknown) => typeof value === 'string' ? value : undefined
const strings = (value: unknown) => Array.isArray(value) ? value.filter((part): part is string => typeof part === 'string') : []

function matchesBitmapSignature(bytes: Buffer, mime: string): boolean {
  switch (mime) {
    case 'image/png': return bytes.subarray(0, 8).equals(PNG_SIGNATURE)
    case 'image/jpeg': return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
    case 'image/gif': {
      const header = bytes.toString('latin1', 0, 6)
      return header === 'GIF87a' || header === 'GIF89a'
    }
    case 'image/webp': return bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP'
    default: return false
  }
}

function validateChatImages(value: unknown): ChatSendImage[] {
  if (!Array.isArray(value)) throw new Error('图片列表格式无效')
  if (value.length > CHAT_IMAGES_MAX) throw new Error(`每条消息最多附带 ${CHAT_IMAGES_MAX} 张图片`)
  let totalBytes = 0
  return value.map((image, i) => {
    const label = `第 ${i + 1} 张图片`
    if (!image || typeof image !== 'object') throw new Error(`${label}格式无效`)
    const { mime, base64, name: rawName } = image as Record<string, unknown>
    if (typeof mime !== 'string' || !CHAT_IMAGE_MIMES.has(mime)) {
      throw new Error(`${label}的格式不受支持，请使用 JPEG、PNG、WebP 或 GIF`)
    }
    if (typeof base64 !== 'string' || !base64.length || base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
      throw new Error(`${label}的 Base64 数据无效`)
    }
    const byteLength = base64.length * 3 / 4 - (base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0)
    if (byteLength > CHAT_IMAGE_MAX_BYTES) throw new Error(`${label}超过 8 MiB`)
    totalBytes += byteLength
    if (totalBytes > CHAT_IMAGES_TOTAL_MAX_BYTES) throw new Error('图片总大小不能超过 24 MiB')
    const bytes = Buffer.from(base64, 'base64')
    if (!bytes.length || bytes.toString('base64') !== base64) throw new Error(`${label}的 Base64 数据无效`)
    if (!matchesBitmapSignature(bytes, mime)) throw new Error(`${label}的文件内容与声明格式不符`)
    const name = str(rawName)?.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, '').trim().match(/^.{0,120}/u)?.[0]
    return { bytes, mime, ...(name ? { name } : {}) }
  })
}

export function validateChatSend(body: Record<string, unknown>): ChatSend {
  const images = body.images === undefined ? [] : validateChatImages(body.images)
  const text = (str(body.text) ?? '').trim()
  if ((!text && !images.length) || text.length > 4000) throw new Error('请输入 1 至 4000 字的消息或附带图片')
  const result: ChatSend = { text, ...(images.length ? { images } : {}) }
  if (body.via !== undefined) {
    if (body.via !== 'visit' && body.via !== 'sandbox') throw new Error('对话来源信息无效')
    result.via = body.via
  }
  if (body.nearResident !== undefined) {
    if (typeof body.nearResident !== 'boolean') throw new Error('伙伴距离信息无效')
    result.nearResident = body.nearResident
  }
  for (const key of PLACE_KEYS) {
    const value = body[key]
    if (value === undefined) continue
    if (typeof value !== 'string' || value.length > 160 || /[\x00-\x1f\x7f\u2028\u2029]/.test(value)) {
      throw new Error('游览地点信息无效')
    }
    if (value.trim()) result[key] = value.trim()
  }
  return result
}

export function chatMirrorItem(event: EventEnvelope): ChatMirrorItem | null {
  const meta = event.meta ?? {}
  const { cursor, ts } = event
  const base = { id: cursor, cursor, ts }
  const text = str(meta.text)
  const blobs = event.blobs ?? []
  const images = blobs.filter(blob => CHAT_IMAGE_MIMES.has(blob.mime))
    .map(blob => ({ ref: blob.handle, mime: blob.mime, ...(blob.name ? { name: blob.name } : {}) }))
  const otherAttachments = blobs.length - images.length
  const attachments = { ...(images.length ? { images } : {}), ...(otherAttachments ? { attachments: otherAttachments } : {}) }
  if (event.source === 'house' && event.type === HOUSE_CHAT && (text !== undefined || images.length || otherAttachments)) {
    const via = meta.via === 'sandbox' ? 'sandbox' : 'visit'
    const place: ChatPlace = {}
    for (const key of PLACE_KEYS) {
      const value = str(meta[key])
      if (value) place[key] = value
    }
    return { ...base, role: 'user', via, ...(text !== undefined ? { text } : {}),
      ...(Object.keys(place).length ? { place } : {}), ...attachments }
  }
  if (event.source !== DESKTOP) return null
  switch (event.type) {
    case 'desktop-pet.message':
    case 'desktop-pet.speech': {
      const via = event.type === 'desktop-pet.speech' ? 'voice' : meta.via === 'chat' ? 'chat' : 'bubble'
      const words = via === 'voice' ? str(meta.transcript) ?? text : text
      return words !== undefined || images.length || otherAttachments
        ? { ...base, role: 'user', via, text: words, ...attachments } : null
    }
    case 'desktop-pet.answer': {
      const askId = str(meta.askId)
      if (!askId) return null
      return { ...base, role: 'user', via: 'chat', text, answer: {
        askId,
        ...(typeof meta.index === 'number' ? { index: meta.index } : {}),
        ...(meta.dismissed === true ? { dismissed: true } : {}),
      } }
    }
    case 'desktop-pet.self': {
      if (meta.kind === 'say') {
        const beats: Beat[] = []
        for (const beat of Array.isArray(meta.beats) ? meta.beats : []) {
          if (!beat || typeof beat !== 'object' || typeof beat.text !== 'string' || !beat.text) continue
          const mood = beat.mood && typeof beat.mood === 'object' && !Array.isArray(beat.mood)
            ? Object.fromEntries(Object.entries(beat.mood).filter(([, value]) => typeof value === 'string')) as Record<string, string>
            : undefined
          beats.push({ text: beat.text, ...(mood ? { mood } : {}) })
        }
        return beats.length || images.length || otherAttachments ? { ...base, role: 'assistant', via: 'chat', beats, ...attachments } : null
      }
      if (meta.kind === 'ask' && str(meta.askId) && str(meta.question)) {
        return { ...base, role: 'assistant', via: 'chat', text: str(meta.question),
          ask: { askId: str(meta.askId)!, options: strings(meta.options), own: meta.own !== false } }
      }
      if (meta.kind === 'activity') {
        const activity = strings(meta.steps)
        if (activity.length) return { ...base, role: 'system', via: 'chat', activity }
      }
    }
  }
  return null
}

export function collectChatImageRefs(events: readonly EventEnvelope[]): Set<string> {
  const refs = new Set<string>()
  for (const event of events) {
    for (const image of chatMirrorItem(event)?.images ?? []) refs.add(image.ref)
  }
  return refs
}

function chatRefs(events: readonly EventEnvelope[]) {
  const withdrawn = new Set<number>()
  const transcripts = new Map<number, string>()
  for (const event of events) {
    const meta = event.meta
    if (event.source !== DESKTOP || event.type !== 'desktop-pet.self' || typeof meta?.cursor !== 'number') continue
    if (meta.kind === 'withdrawn') withdrawn.add(meta.cursor)
    if (meta.kind === 'transcript' && typeof meta.text === 'string') transcripts.set(meta.cursor, meta.text)
  }
  return { withdrawn, transcripts }
}

export function mirrorChatEvents(events: readonly EventEnvelope[]) {
  const ordered = [...events].sort((a, b) => a.cursor - b.cursor)
  const { withdrawn, transcripts } = chatRefs(ordered)
  const appended: ChatMirrorItem[] = []
  for (const event of ordered) {
    const item = chatMirrorItem(event)
    if (!item || (item.via !== 'visit' && item.via !== 'sandbox' && withdrawn.has(item.cursor))) continue
    const transcript = item.via === 'voice' ? transcripts.get(item.cursor) : undefined
    if (transcript !== undefined) item.text = transcript
    appended.push(item)
  }
  return { appended, withdrawn: [...withdrawn], transcripts: [...transcripts] }
}

export function readChatEvents(store: EventStoreReader, toCursor: number, fromCursor?: number) {
  const window = fromCursor === undefined ? { limit: HISTORY_EVENTS_PER_SOURCE } : { fromCursor }
  return [DESKTOP, 'house'].flatMap(source =>
    store.range({ source, toCursor, ...window }).filter(event => event.source === source))
}
