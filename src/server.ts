import { fileURLToPath } from 'node:url'
/**
 * 微缩屋本机 HTTP 静态页 + SSE 实时推送服务（仅绑定 127.0.0.1）。
 *
 * 若首选端口（默认 7791）正被外部独立终端占用，自动退避到 7792..7796/7798（避开 7797 桌宠端口）保证 World 正常启动，
 * 仅在确认首选端口属于同协议微缩屋网关后才镜像状态，并在首选端口释放后自动迁回。
 */
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { connect as netConnect, type Socket } from 'node:net'
import { readFile } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import type { WorldMapThemeId } from './config.ts'
import { findWorldPackRecord, isContainedWorldAsset, isPathInExtraWorldRoots, readMergedWorldLayout, serveWorldRequest, worldCatalog, writeUserWorldLayoutAtomic, type WorldScanOptions } from './world-meta.ts'
import { HOUSE_MIME_TYPES, figureCatalog, houseCors, resolveDesktopPetWebDir, resolveHousePagePath, serveFigureRequest, type InstalledFigurePack, type OutfitSelection } from './figures.ts'
import { supportsBedPose, type BedPose } from './mapper.ts'
import { resolvePackAsset, scanScenes, sceneCatalog, serveSceneRequest, type SceneScanOptions } from './scene-registry.ts'
import type { EventEnvelope, EventStoreReader, WorldStreamSocket } from 'cortico/core/types.ts'
import {
  CHAT_IMAGE_MIMES, CHAT_SEND_MAX_BODY_BYTES, CHAT_STANDALONE, chatMirrorItem, collectChatImageRefs,
  mirrorChatEvents, readChatEvents, validateChatSend, type ChatMirrorItem, type ChatSend,
} from './chat-mirror.ts'
import { ViewAssets } from './view-bridge.ts'
import { buildCreatorKitZip, creatorDocAsset } from './creator-kit.ts'
import { resolveBotAvatarFile } from './bot-avatar.ts'

export { resolveBotAvatarFile } from './bot-avatar.ts'

export interface HouseLivePayload {
  mode: 'live' | 'demo'
  botName?: string
  avatarRev?: string
  visitorHelperUrl?: string
  defaultMapTheme?: WorldMapThemeId
  activeMapTheme?: WorldMapThemeId
  scene?: string
  sceneUnavailable?: boolean
  saySeq?: number
  sayAt?: string
  room?: string
  spot?: string
  bedPose?: BedPose
  petPosture?: 'sit' | 'sleep'
  activity?: string
  emoji?: string
  outfit?: string
  figureScheme?: string
  say?: string
  act?: string
  weather?: 'clear' | 'rain'
  weatherDesc?: string
  studyNote?: string
  since?: string
  updatedAt: string
}

export type ExternalStatePatchResult =
  | { ok: true; state: HouseLivePayload }
  | { ok: false; status?: number; error: string }

const HOST = '127.0.0.1'
const CREATOR_DOC_ROOT = fileURLToPath(new URL('../web/docs/', import.meta.url))

export const HOUSE_GATEWAY_SERVICE = 'rain-world-house-gateway'
const SSE_HEARTBEAT_MS = 25_000
const SSE_MAX_BACKPRESSURE = 512 * 1024
const CHAT_POLL_MS = 450

const apiOk = (body: object) => ({ status: 200, body })
const apiError = (status: number, error: string) => ({ status, body: { ok: false, error } })

class JsonBodyTooLargeError extends Error {}

function readJsonBody(req: IncomingMessage, maxBytes = 65536, closeOnLimit = true): Promise<Record<string, unknown>> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      if (size > maxBytes) return
      size += chunk.length
      if (size > maxBytes) {
        chunks.length = 0
        rejectBody(new JsonBodyTooLargeError('payload too large'))
        if (closeOnLimit) req.destroy()
      } else {
        chunks.push(chunk)
      }
    })
    req.on('end', () => {
      if (size > maxBytes) return
      try {
        const parsed = size ? JSON.parse(Buffer.concat(chunks, size).toString('utf8')) : {}
        resolveBody(typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {})
      } catch (err) {
        rejectBody(err)
      }
    })
    req.on('error', rejectBody)
  })
}

export class HouseServer {
  private readonly instanceId = randomUUID()
  private readonly chatBlobToken = randomBytes(16).toString('hex')
  private server: Server | null = null
  private readonly sseClients = new Set<ServerResponse>()
  private readonly viewClients = new Set<WorldStreamSocket>()
  private readonly viewAssets = new ViewAssets()
  private readonly chatClients = new Set<ServerResponse>()
  private readonly chatImageRefs = new Set<string>()
  private chatTimer: ReturnType<typeof setInterval> | null = null
  private lastChatCursor: number | null = 0
  private readonly chatStore?: EventStoreReader
  private readonly chatUserName?: () => string
  private readonly onChatSend?: (input: ChatSend) => Promise<EventEnvelope>
  private readonly readChatBlob?: (handle: string) => { bytes: Uint8Array; mime: string } | null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private boundPort: number | null = null
  private preferredPort: number
  private houseDir: string
  private dataDir?: string
  private readonly botDir?: string
  private figuresDir?: string
  private readonly webDir: string
  private mirrorPending: HouseLivePayload | null = null
  private mirrorInFlight = false
  private mirrorFailedPort: number | null = null
  private mirrorVerifyFailUntilMs = 0
  private mirrorRetryTimer: ReturnType<typeof setTimeout> | null = null
  private listFigures?: () => InstalledFigurePack[]
  private state: HouseLivePayload
  private readonly sceneOptions: () => SceneScanOptions
  private readonly worldOptions?: () => WorldScanOptions
  private readonly onExternalPatch?: (patch: Record<string, unknown>) => OutfitSelection | null | undefined
  private readonly onExternalStatePatch?: (patch: Record<string, unknown>) => ExternalStatePatchResult
  private readonly onWorldThemeChange?: (theme: unknown, expectedTheme: unknown) => ExternalStatePatchResult
  private readonly onExternalDemo?: () => ExternalStatePatchResult

  constructor(opts: {
    port: number
    houseDir: string
    dataDir?: string
    botDir?: string
    figuresDir?: string
    desktopPetWebDir?: string
    listFigures?: () => InstalledFigurePack[]
    initialState: HouseLivePayload
    scenesDir?: string
    defaultScene?: string
    sceneOptions?: () => SceneScanOptions
    worldOptions?: () => WorldScanOptions
    onExternalPatch?: (patch: Record<string, unknown>) => OutfitSelection | null | undefined
    onExternalStatePatch?: (patch: Record<string, unknown>) => ExternalStatePatchResult
    onWorldThemeChange?: (theme: unknown, expectedTheme: unknown) => ExternalStatePatchResult
    onExternalDemo?: () => ExternalStatePatchResult
    chatStore?: EventStoreReader
    chatUserName?: () => string
    onChatSend?: (input: ChatSend) => Promise<EventEnvelope>
    readChatBlob?: (handle: string) => { bytes: Uint8Array; mime: string } | null
  }) {
    this.preferredPort = opts.port
    this.houseDir = resolve(opts.houseDir)
    this.dataDir = opts.dataDir ? resolve(opts.dataDir) : undefined
    this.botDir = opts.botDir?.trim() ? resolve(opts.botDir) : undefined
    this.figuresDir = opts.figuresDir ? resolve(opts.figuresDir) : undefined
    this.webDir = opts.desktopPetWebDir !== undefined ? opts.desktopPetWebDir : resolveDesktopPetWebDir()
    this.listFigures = opts.listFigures
    this.state = this.stateWithAvatar(opts.initialState)
    this.sceneOptions = opts.sceneOptions ?? (() => ({ scenesDir: opts.scenesDir, defaultScene: opts.defaultScene }))
    this.worldOptions = opts.worldOptions
    this.onExternalPatch = opts.onExternalPatch
    this.onExternalStatePatch = opts.onExternalStatePatch
    this.onWorldThemeChange = opts.onWorldThemeChange
    this.onExternalDemo = opts.onExternalDemo
    this.chatStore = opts.chatStore
    this.chatUserName = opts.chatUserName
    this.onChatSend = opts.onChatSend
    this.readChatBlob = opts.readChatBlob
  }

  get port(): number | null {
    return this.boundPort
  }

  get preferred(): number {
    return this.preferredPort
  }

  get isFallback(): boolean {
    return this.preferredPort !== 0 && this.boundPort !== null && this.boundPort !== this.preferredPort
  }

  get url(): string {
    const p = this.boundPort ?? this.preferredPort
    return `http://${HOST}:${p}/`
  }

  get clientCount(): number {
    return this.sseClients.size + this.viewClients.size
  }

  currentState(): HouseLivePayload {
    return { ...this.state }
  }

  setHouseDir(dir: string): void {
    this.houseDir = resolve(dir)
  }

  async start(): Promise<void> {
    if (this.server) return
    const candidates = [this.preferredPort, 7792, 7793, 7794, 7795, 7796, 7798, 0].filter(
      (v, i, a) => a.indexOf(v) === i,
    )
    for (const p of candidates) {
      const ok = await this.tryListen(p)
      if (ok) {
        this.startHeartbeat()
        if (this.isFallback) this.mirrorState(this.state)
        return
      }
    }
  }

  async updatePort(nextPreferred: number): Promise<void> {
    if (nextPreferred === this.preferredPort && this.boundPort === nextPreferred) return
    this.preferredPort = nextPreferred
    this.resetMirrorState()
    await this.stop(true)
    await this.start()
  }

  /** 若当前因冲突退避在备用端口，尝试迁回首选端口；首选仍被占用则保持现有连接不断。 */
  async tryReclaimPreferred(): Promise<boolean> {
    if (!this.isFallback) return false
    const probe = createServer((req, res) => { void this.handleRequest(req, res) })
    const claimed = await new Promise<boolean>((done) => {
      const onErr = () => {
        probe.close()
        done(false)
      }
      probe.once('error', onErr)
      probe.listen(this.preferredPort, HOST, () => {
        probe.removeListener('error', onErr)
        done(true)
      })
    })
    if (!claimed) return false

    this.resetMirrorState()
    const old = this.server
    const redirectMsg = `event: redirect\ndata: ${JSON.stringify({ url: `http://${HOST}:${this.preferredPort}/` })}\n\n`
    for (const c of this.sseClients) {
      try {
        if (!c.writableEnded && !c.destroyed) c.write(redirectMsg)
        c.end()
      } catch { /* ignore */ }
    }
    this.sseClients.clear()
    this.chatClients.clear()
    if (!this.viewClients.size) this.stopChatPoll()
    if (old) await new Promise<void>((r) => old.close(() => r()))
    this.server = probe
    this.boundPort = this.preferredPort
    return true
  }

  publish(nextBase: HouseLivePayload, transient?: { say?: string; act?: string }): void {
    const cue = Boolean(transient?.say || transient?.act)
    const priorSeq = this.state.saySeq ?? 0
    const saySeq = cue ? Math.max(nextBase.saySeq ?? 0, priorSeq + 1) : Math.max(nextBase.saySeq ?? 0, priorSeq)
    const sayAt = cue && (nextBase.saySeq ?? 0) > priorSeq ? nextBase.sayAt :
      cue ? new Date().toISOString() : (nextBase.saySeq ?? 0) >= priorSeq ? nextBase.sayAt : this.state.sayAt
    this.state = this.stateWithAvatar({ ...nextBase, ...(saySeq ? { saySeq, sayAt } : {}) })
    const wire: HouseLivePayload = {
      ...this.state,
      ...(transient?.say ? { say: transient.say } : {}),
      ...(transient?.act ? { act: transient.act } : {}),
    }
    this.broadcast('state', wire)

    if (this.isFallback) this.mirrorState(wire)
  }

  broadcastWorlds(): void { this.broadcast('worlds', {}) }
  broadcastScenes(): void { this.broadcast('scenes', {}) }

  private sendView(client: WorldStreamSocket, event: string, data: object): void {
    if (client.open) {
      try { client.send(JSON.stringify({ event, data })); return }
      catch { client.close('House stream write failed') }
    }
    this.viewClients.delete(client)
    if (!this.chatClients.size && !this.viewClients.size) this.stopChatPoll()
  }

  connectView(client: WorldStreamSocket): void {
    if (!client.open) return
    const state = this.freshState()
    this.startChatPoll()
    this.viewClients.add(client)
    client.onClose(() => {
      this.viewClients.delete(client)
      if (!this.chatClients.size && !this.viewClients.size) this.stopChatPoll()
    })
    this.sendView(client, 'state', state)
    this.sendView(client, 'chat', { latestCursor: this.lastChatCursor ?? 0, ready: true })
  }

  private broadcast(event: string, data: object): void {
    const frame = "event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n"
    for (const client of event === 'chat' ? this.chatClients : this.sseClients) this.writeSse(client, frame)
    for (const client of this.viewClients) this.sendView(client, event, data)
  }

  private startHeartbeat(): void {
    if (this.heartbeatTimer) return
    this.heartbeatTimer = setInterval(() => {
      if (this.clientCount && this.botDir) {
        const state = this.stateWithAvatar(this.state)
        if (state.avatarRev !== this.state.avatarRev) {
          this.state = state
          this.broadcast('state', state)
        }
      }
      for (const client of Array.from(this.sseClients)) {
        this.writeSse(client, ': keepalive\n\n')
      }
    }, SSE_HEARTBEAT_MS)
    this.heartbeatTimer.unref?.()
  }

  private stopHeartbeat(): void {
    if (!this.heartbeatTimer) return
    clearInterval(this.heartbeatTimer)
    this.heartbeatTimer = null
  }

  private stopChatPoll(): void {
    if (this.chatTimer) clearInterval(this.chatTimer)
    this.chatTimer = null
  }

  private removeSse(client: ServerResponse): void {
    this.sseClients.delete(client)
    this.chatClients.delete(client)
    if (!this.chatClients.size && !this.viewClients.size) this.stopChatPoll()
  }

  private rememberChatImages(items: readonly ChatMirrorItem[]): void {
    for (const item of items) {
      for (const image of item.images ?? []) this.chatImageRefs.add(image.ref)
    }
  }

  private pollChat(): void {
    if (!this.chatStore || (!this.chatClients.size && !this.viewClients.size)) return
    try {
      const latestCursor = this.chatStore.latestCursor()
      if (latestCursor === this.lastChatCursor) return
      if (this.lastChatCursor === null || latestCursor < this.lastChatCursor) {
        if (this.lastChatCursor !== null) this.chatImageRefs.clear()
        this.lastChatCursor = latestCursor
        this.broadcast('chat', { latestCursor, ready: true })
        return
      }
      const delta = mirrorChatEvents(readChatEvents(this.chatStore, latestCursor, this.lastChatCursor + 1))
      this.lastChatCursor = latestCursor
      if (delta.appended.length || delta.withdrawn.length || delta.transcripts.length) {
        this.rememberChatImages(delta.appended)
        this.broadcast('chat', { cursor: latestCursor, latestCursor, ...delta })
      }
    } catch { /* Keep the cursor for the next poll if the store is temporarily unavailable. */ }
  }

  private startChatPoll(): void {
    if (this.chatStore && !this.chatTimer) {
      try { this.lastChatCursor = this.chatStore.latestCursor() }
      catch { this.lastChatCursor = null }
      this.chatTimer = setInterval(() => this.pollChat(), CHAT_POLL_MS)
      this.chatTimer.unref?.()
    } else {
      this.pollChat()
    }
  }

  private addChatClient(client: ServerResponse, ready: boolean): void {
    this.startChatPoll()
    this.chatClients.add(client)
    if (ready) this.writeSse(client, `event: chat\ndata: ${JSON.stringify({ latestCursor: this.lastChatCursor ?? 0, ready: true })}\n\n`)
  }

  private writeSse(client: ServerResponse, chunk: string): boolean {
    if (client.writableEnded || client.destroyed || client.writableLength > SSE_MAX_BACKPRESSURE) {
      this.removeSse(client)
      try { client.destroy() } catch { /* ignore */ }
      return false
    }
    try {
      client.write(chunk)
      return true
    } catch {
      this.removeSse(client)
      try { client.destroy() } catch { /* ignore */ }
      return false
    }
  }

  private resetMirrorState(): void {
    this.mirrorPending = null
    this.mirrorFailedPort = null
    this.mirrorVerifyFailUntilMs = 0
    if (this.mirrorRetryTimer) {
      clearTimeout(this.mirrorRetryTimer)
      this.mirrorRetryTimer = null
    }
  }

  private scheduleMirrorRetry(delayMs: number): void {
    if (this.mirrorRetryTimer || !this.isFallback || !this.mirrorPending) return
    this.mirrorRetryTimer = setTimeout(() => {
      this.mirrorRetryTimer = null
      if (this.mirrorPending && this.isFallback) this.pumpMirror()
    }, Math.max(50, delayMs))
    this.mirrorRetryTimer.unref?.()
  }

  /**
   * 在同一条已建立的本机 TCP 连接上先后完成 GET /api/house-identity 验身与 POST /api/state 镜像，
   * 杜绝两次独立请求之间目标端口换监听导致的 TOCTOU 状态泄漏。
   */
  private sendMirroredOnSingleSocket(port: number, payload: HouseLivePayload): Promise<boolean> {
    return new Promise((done) => {
      let settled = false
      const finish = (ok: boolean, socket?: Socket) => {
        if (settled) return
        settled = true
        if (socket && !socket.destroyed) socket.destroy()
        done(ok)
      }
      const socket = netConnect({ host: HOST, port })
      const timer = setTimeout(() => finish(false, socket), 900)
      timer.unref?.()
      const endWith = (ok: boolean) => {
        clearTimeout(timer)
        finish(ok, socket)
      }
      socket.once('error', () => endWith(false))
      socket.once('connect', () => {
        const getReq = httpRequest(
          {
            host: HOST,
            port,
            method: 'GET',
            path: '/api/house-identity',
            createConnection: () => socket,
            agent: false,
            headers: { Host: `${HOST}:${port}`, Connection: 'keep-alive' },
          },
          (getRes) => {
            const chunks: Buffer[] = []
            getRes.on('data', (c: Buffer) => chunks.push(c))
            getRes.on('error', () => endWith(false))
            getRes.on('end', () => {
              if (getRes.statusCode !== 200 || socket.destroyed || !socket.writable) {
                endWith(false)
                return
              }
              let data: Record<string, unknown>
              try {
                data = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>
              } catch {
                endWith(false)
                return
              }
              if (
                data?.ok !== true ||
                data?.service !== HOUSE_GATEWAY_SERVICE ||
                data?.role !== 'standalone-viewer' ||
                data?.mirrorCompatible !== true ||
                typeof data?.instanceId !== 'string' ||
                !data.instanceId
              ) {
                endWith(false)
                return
              }
              if (!this.isFallback || this.preferredPort !== port || socket.destroyed || !socket.writable) {
                endWith(false)
                return
              }
              const bodyBuf = Buffer.from(JSON.stringify(payload), 'utf8')
              const postReq = httpRequest(
                {
                  host: HOST,
                  port,
                  method: 'POST',
                  path: '/api/state',
                  createConnection: () => socket,
                  agent: false,
                  headers: {
                    Host: `${HOST}:${port}`,
                    'Content-Type': 'application/json',
                    'Content-Length': String(bodyBuf.byteLength),
                    'X-House-State-Mirror': '1',
                    'X-House-Mirror-Instance': data.instanceId,
                    Connection: 'close',
                  },
                },
                (postRes) => {
                  postRes.resume()
                  postRes.on('error', () => endWith(false))
                  postRes.on('end', () => endWith(postRes.statusCode === 200))
                },
              )
              postReq.on('error', () => endWith(false))
              postReq.end(bodyBuf)
            })
          },
        )
        getReq.on('error', () => endWith(false))
        getReq.end()
      })
    })
  }

  private mirrorState(wire: HouseLivePayload): void {
    if (!this.isFallback) return
    const prev = this.mirrorPending
    if (prev && (prev.say || prev.act) && !wire.say && !wire.act && prev.saySeq === wire.saySeq) {
      this.mirrorPending = {
        ...wire,
        ...(prev.say ? { say: prev.say } : {}),
        ...(prev.act ? { act: prev.act } : {}),
      }
    } else {
      this.mirrorPending = wire
    }
    this.pumpMirror()
  }

  private pumpMirror(): void {
    if (this.mirrorInFlight || !this.mirrorPending || !this.isFallback) return
    const now = Date.now()
    if (this.mirrorFailedPort === this.preferredPort && now < this.mirrorVerifyFailUntilMs) {
      this.scheduleMirrorRetry(this.mirrorVerifyFailUntilMs - now)
      return
    }
    this.mirrorInFlight = true
    void (async () => {
      try {
        while (this.mirrorPending && this.isFallback) {
          const port = this.preferredPort
          const payload = this.mirrorPending
          this.mirrorPending = null
          const ok = await this.sendMirroredOnSingleSocket(port, payload)
          if (!ok) {
            this.mirrorFailedPort = port
            this.mirrorVerifyFailUntilMs = Date.now() + 3_000
            if (!this.mirrorPending) this.mirrorPending = payload
            this.scheduleMirrorRetry(3_000)
            break
          }
          this.mirrorFailedPort = null
        }
      } finally {
        this.mirrorInFlight = false
        if (this.mirrorPending && this.isFallback && Date.now() >= this.mirrorVerifyFailUntilMs) {
          this.pumpMirror()
        }
      }
    })()
  }

  async stop(keepView = false): Promise<void> {
    if (!keepView) {
      for (const client of this.viewClients) client.close('House stopped')
      this.viewClients.clear()
    }
    this.stopHeartbeat()
    if (!this.viewClients.size) this.stopChatPoll()
    this.resetMirrorState()
    for (const client of this.sseClients) {
      try { client.end() } catch { /* ignore */ }
    }
    this.sseClients.clear()
    this.chatClients.clear()
    this.chatImageRefs.clear()
    const srv = this.server
    this.server = null
    this.boundPort = null
    if (srv) {
      await new Promise<void>((r) => srv.close(() => r()))
    }
  }

  private isOwnOrigin(origin: string): boolean {
    const port = this.boundPort ?? this.preferredPort
    return origin === `http://${HOST}:${port}` || origin === `http://localhost:${port}`
  }

  private isChatOrigin(req: IncomingMessage): boolean {
    return this.isOwnOrigin('http://' + req.headers.host)
      && (req.headers.origin === undefined || this.isOwnOrigin(req.headers.origin))
  }

  private hasValidChatBlobToken(token: string | null): boolean {
    if (!token || token.length !== this.chatBlobToken.length) return false
    return timingSafeEqual(Buffer.from(token, 'utf8'), Buffer.from(this.chatBlobToken, 'utf8'))
  }

  private async handleChat(req: IncomingMessage, res: ServerResponse, { pathname, searchParams }: URL, cors: Record<string, string>): Promise<void> {
    const headers = { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
    const send = (status: number, body: object) => res.writeHead(status, headers).end(JSON.stringify(body))
    if (!this.isChatOrigin(req)) {
      // Private conversation data uses the visitor's own origin.
      res.writeHead(403, { 'Cache-Control': 'no-store' }).end()
      return
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, headers).end()
      return
    }
    if (pathname === '/api/chat/history' && req.method === 'GET') {
      send(200, this.chatHistory())
      return
    }
    if (pathname === '/api/chat/blob' && req.method === 'GET') {
      // Cross-origin or cross-port embedded image fetches may trigger same-site/cross-site headers.
      const fetchSite = req.headers['sec-fetch-site']
      const hasToken = this.hasValidChatBlobToken(searchParams.get('t'))
      if ((fetchSite === 'cross-site' || fetchSite === 'same-site') && !hasToken) {
        res.writeHead(403, { 'Cache-Control': 'no-store' }).end()
        return
      }
      const result = this.chatBlob(searchParams.get('ref'))
      if (!result.blob) {
        send(result.status, { ok: false, error: result.error })
        return
      }
      const { blob } = result
      res.writeHead(200, {
        ...cors,
        'Content-Type': blob.mime,
        'Content-Length': blob.bytes.byteLength,
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      }).end(Buffer.from(blob.bytes))
      return
    }
    if (pathname === '/api/chat/send' && req.method === 'POST') {
      if (!req.headers.origin || !this.isOwnOrigin(req.headers.origin)) {
        res.writeHead(403, { 'Cache-Control': 'no-store' }).end()
        return
      }
      let body: Record<string, unknown>
      try { body = await readJsonBody(req, CHAT_SEND_MAX_BODY_BYTES, false) }
      catch (err) {
        if (err instanceof JsonBodyTooLargeError) send(413, { ok: false, error: '消息请求体不能超过 34 MiB' })
        else send(400, { ok: false, error: '消息格式无效，请发送有效的 JSON' })
        return
      }
      const result = await this.chatSend(body)
      send(result.status, result.body)
      return
    }
    send(405, { ok: false, error: '请求方式无效' })
  }

  private chatHistory() {
    const latestCursor = this.chatStore?.latestCursor() ?? 0
    const items = this.chatStore ? mirrorChatEvents(readChatEvents(this.chatStore, latestCursor)).appended : []
    this.rememberChatImages(items)
    const activity = items.at(-1)?.activity
    return { ok: true, available: Boolean(this.chatStore && this.onChatSend), standalone: !this.chatStore,
      botName: this.state.botName || '', userName: this.chatUserName?.() || '你', items, latestCursor,
      blobToken: this.chatBlobToken, ...(activity ? { activity } : {}) }
  }

  private chatBlob(ref: string | null) {
    if (!ref?.trim() || ref.length > 256 || /[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(ref)) {
      return { status: 400, error: '图片引用无效' } as const
    }
    if (!this.readChatBlob || !this.chatStore) return { status: 503, error: '对话图片暂不可用' } as const
    if (!this.chatImageRefs.has(ref)) {
      const events = readChatEvents(this.chatStore, this.chatStore.latestCursor())
      for (const knownRef of collectChatImageRefs(events)) this.chatImageRefs.add(knownRef)
    }
    const blob = this.chatImageRefs.has(ref) ? this.readChatBlob(ref) : null
    if (!blob || !CHAT_IMAGE_MIMES.has(blob.mime)) return { status: 404, error: '找不到对话图片' } as const
    return { blob } as const
  }

  private async chatSend(body: Record<string, unknown>) {
    let input: ChatSend
    try { input = validateChatSend(body) }
    catch (err) { return apiError(400, err instanceof Error ? err.message : '消息格式无效') }
    if (!this.onChatSend || !this.chatStore) return apiError(503, CHAT_STANDALONE)
    try {
      const stored = await this.onChatSend(input)
      const item = chatMirrorItem(stored)
      if (item) this.rememberChatImages([item])
      this.pollChat()
      return apiOk({ ok: true, item, cursor: stored.cursor })
    } catch { return apiError(503, '伙伴暂时无法接收消息，请稍后重试') }
  }

  private saveLayout(body: Record<string, unknown>, dataDir: string) {
    const rawLayout = body.layout ?? body
    const baseUpdatedAt = typeof body.baseUpdatedAt === 'string' ? body.baseUpdatedAt
      : typeof (rawLayout as Record<string, unknown>)?.baseUpdatedAt === 'string'
        ? String((rawLayout as Record<string, unknown>).baseUpdatedAt) : undefined
    const saved = writeUserWorldLayoutAtomic(dataDir, this.houseDir, rawLayout, { baseUpdatedAt, force: body.force === true })
    if (!saved.ok) return apiError(saved.status, saved.error)
    this.broadcast('layout', { updatedAt: saved.layout.updatedAt })
    return apiOk({ ok: true, updatedAt: saved.layout.updatedAt, layout: saved.layout })
  }

  private worldLayout() {
    return { ok: true, writable: Boolean(this.dataDir), layout: readMergedWorldLayout(this.houseDir, this.dataDir) }
  }

  private requestDemo() {
    if (this.onExternalDemo) {
      const result = this.onExternalDemo()
      return result.ok ? apiOk({ ok: true, state: result.state }) : apiError(result.status ?? 409, result.error)
    }
    this.publish({ mode: 'demo', updatedAt: new Date().toISOString() })
    return apiOk({ ok: true, state: this.state })
  }

  currentStateSnapshot(): HouseLivePayload { return { ...this.freshState() } }

  async invokeViewApi(input: unknown) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return apiError(400, 'Invalid view API request')
    const { method, path, body: value } = input as Record<string, unknown>
    if (typeof path !== 'string' || (method !== 'GET' && method !== 'POST')) return apiError(400, 'Invalid view API request')
    const body = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
    switch (method + ' ' + path) {
      case 'GET /api/state': return apiOk(this.currentStateSnapshot())
      case 'POST /api/state': {
        if (Buffer.byteLength(JSON.stringify(body)) > 16 * 1024) return apiError(413, 'State patch is too large')
        if (!this.onExternalStatePatch) return apiError(404, 'State patching is unavailable')
        const result = this.onExternalStatePatch(body)
        if (!result.ok) return apiError(result.status ?? 400, result.error)
        return apiOk({ ok: true, state: this.currentStateSnapshot() })
      }
      case 'GET /api/scenes': return apiOk(sceneCatalog(this.scanOptions()))
      case 'GET /api/worlds': return apiOk(worldCatalog(this.currentWorldOptions()))
      case 'GET /api/figures': return apiOk(figureCatalog(this.figureMounts()))
      case 'GET /api/world-layout': return apiOk(this.worldLayout())
      case 'POST /api/world-layout':
        if (!this.dataDir) return apiError(403, 'World layout is read-only')
        if (Buffer.byteLength(JSON.stringify(body)) > 512 * 1024) return apiError(413, 'World layout is too large')
        return this.saveLayout(body, this.dataDir)
      case 'GET /api/chat/history': return apiOk(this.chatHistory())
      case 'POST /api/chat/send':
        if (Buffer.byteLength(JSON.stringify(body)) > CHAT_SEND_MAX_BODY_BYTES) return apiError(413, '消息请求体不能超过 34 MiB')
        return this.chatSend(body)
      case 'POST /api/world-theme': {
        if (Buffer.byteLength(JSON.stringify(body)) > 1024) return apiError(413, 'World theme request is too large')
        const result = this.onWorldThemeChange?.(body.theme, body.expectedTheme)
        if (!result) return apiError(404, 'World theme switching is unavailable')
        return result.ok ? apiOk(result) : apiError(result.status ?? 400, result.error)
      }
      case 'POST /api/demo': return this.requestDemo()
      default: return apiError(404, 'Unknown view API route')
    }
  }

  invokeViewAsset(path: unknown) {
    return this.viewAssets.get(path, {
      houseDir: this.houseDir, dataDir: this.dataDir, botDir: this.botDir,
      sceneOptions: () => this.scanOptions(), worldOptions: () => this.currentWorldOptions(),
      figureMounts: () => this.figureMounts(),
      chatBlob: ref => this.chatBlob(ref).blob ?? null,
    })
  }

  private tryListen(port: number): Promise<boolean> {
    const srv = createServer((req, res) => {
      void this.handleRequest(req, res)
    })
    return new Promise((done) => {
      const onError = () => {
        try { srv.close() } catch { /* ignore */ }
        done(false)
      }
      srv.once('error', onError)
      srv.listen(port, HOST, () => {
        srv.removeListener('error', onError)
        const addr = srv.address()
        this.server = srv
        this.boundPort = typeof addr === 'object' && addr ? addr.port : port
        done(true)
      })
    })
  }

  private figureMounts() {
    const { houseDir, figuresDir, webDir, listFigures } = this
    return { houseDir, figuresDir, webDir, listFigures }
  }

  private scanOptions(): SceneScanOptions {
    const options = this.sceneOptions()
    return { ...options, houseDir: options.houseDir ?? this.houseDir }
  }

  private currentWorldOptions(): WorldScanOptions {
    const options = this.worldOptions?.()
    const extraWorldDirs = [...(options?.extraWorldDirs ?? [])]
    if (this.dataDir) {
      const defaultDir = join(this.dataDir, 'worlds')
      if (!extraWorldDirs.includes(defaultDir) && options?.installDir !== defaultDir) extraWorldDirs.push(defaultDir)
    }
    return { ...options, houseDir: this.houseDir, extraWorldDirs }
  }

  private stateWithAvatar(input: HouseLivePayload): HouseLivePayload {
    const { avatarRev: _avatarRev, ...state } = input
    const avatar = resolveBotAvatarFile(this.botDir)
    return avatar ? { ...state, avatarRev: avatar.rev } : state
  }

  private freshState(): HouseLivePayload {
    const state = this.stateWithAvatar(this.state)
    if (!state.scene) {
      if (!state.spot) return state
      const theme = state.activeMapTheme || state.defaultMapTheme || 'rainshore-town'
      const record = findWorldPackRecord(this.currentWorldOptions(), theme)
      const worldSpot = record?.manifest.spots?.find(s => s.id === state.spot)
      if (!worldSpot) {
        return { ...state, scene: '', spot: '', room: '', activity: '', emoji: '', sceneUnavailable: undefined,
          bedPose: undefined, studyNote: undefined, weather: undefined, weatherDesc: undefined }
      }
      return {
        ...state,
        scene: '',
        sceneUnavailable: undefined,
        room: worldSpot.room ?? '',
        studyNote: undefined,
        ...(worldSpot.pose === 'lie' ? {} : { bedPose: undefined }),
      }
    }
    const { scenes } = scanScenes(this.scanOptions())
    if (!scenes.length) {
      return { ...state, scene: '', spot: '', room: '', activity: '', emoji: '', sceneUnavailable: undefined,
        bedPose: undefined, studyNote: undefined, weather: undefined, weatherDesc: undefined }
    }
    const scene = scenes.find(s => s.id === (state.scene ?? ''))
    const spot = scene?.spots.find(s => s.id === state.spot)
    const available = scene && (spot || !state.spot)
    return {
      ...state,
      ...(state.scene ? { sceneUnavailable: available ? undefined : true } : {}),
      ...(state.scene && spot ? { room: spot.room ?? '' } : {}),
      ...(!scene?.capabilities.weather.includes('rain') && state.scene ? { weather: undefined, weatherDesc: undefined } : {}),
      ...(!available ? { bedPose: undefined, studyNote: undefined } : {}),
    }
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const cors = houseCors(req)
    try {
      if (await serveSceneRequest(req, res, this.scanOptions(), cors)) return
      if (await serveWorldRequest(req, res, this.currentWorldOptions(), cors)) return
      if (await serveFigureRequest(req, res, this.figureMounts())) return
      const url = new URL(req.url ?? '/', `http://${HOST}`)
      if (url.pathname === '/api/chat/history' || url.pathname === '/api/chat/send' || url.pathname === '/api/chat/blob') {
        await this.handleChat(req, res, url, cors)
        return
      }
      if (req.method === 'POST' && req.headers.origin && !this.isOwnOrigin(req.headers.origin)) {
        res.writeHead(403).end()
        return
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204, cors).end()
        return
      }

      if (url.pathname === '/api/avatar' && req.method === 'GET') {
        const avatar = resolveBotAvatarFile(this.botDir)
        const bytes = avatar ? await readFile(avatar.path).catch(() => null) : null
        const headers = { ...cors, 'Cache-Control': 'no-store' }
        if (!bytes) {
          res.writeHead(404, headers).end()
          return
        }
        res.writeHead(200, {
          ...headers,
          'Content-Type': 'image/png',
          'X-Content-Type-Options': 'nosniff',
          'Cross-Origin-Resource-Policy': 'same-origin',
        }).end(bytes)
        return
      }

      if (url.pathname === '/api/house-identity' && req.method === 'GET') {
        const isLiveWorld = Boolean(this.onExternalStatePatch)
        res.writeHead(200, {
          ...cors,
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        })
        res.end(JSON.stringify({
          ok: true,
          service: HOUSE_GATEWAY_SERVICE,
          role: isLiveWorld ? 'live-world' : 'standalone-viewer',
          mirrorCompatible: !isLiveWorld,
          instanceId: this.instanceId,
        }))
        return
      }

      if (url.pathname === '/api/events' && req.method === 'GET') {
        res.writeHead(200, {
          ...cors,
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        })
        res.write(`event: state\ndata: ${JSON.stringify(this.freshState())}\n\n`)
        this.sseClients.add(res)
        res.on('close', () => this.removeSse(res))
        if (this.isChatOrigin(req)) this.addChatClient(res, url.searchParams.get('chat') === '1')
        return
      }

      if (url.pathname === '/api/world-theme' && req.method === 'POST' && this.onWorldThemeChange) {
        const headers = { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
        if (!req.headers.origin || !this.isOwnOrigin(req.headers.origin)) {
          res.writeHead(403, headers).end(JSON.stringify({ ok: false, error: '请从雨的世界网页内切换世界' }))
          return
        }
        const body = await readJsonBody(req, 1024)
        const result = this.onWorldThemeChange(body.theme, body.expectedTheme)
        res.writeHead(result.ok ? 200 : result.status ?? 400, headers).end(JSON.stringify(result))
        return
      }

      if (url.pathname === '/api/world-layout' && this.dataDir && (req.method === 'GET' || req.method === 'POST')) {
        const result = req.method === 'GET' ? apiOk(this.worldLayout()) : this.saveLayout(await readJsonBody(req, 512 * 1024), this.dataDir)
        res.writeHead(result.status, { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(JSON.stringify(result.body))
        return
      }

      if (url.pathname === '/api/state' && req.method === 'GET') {
        res.writeHead(200, {
          ...cors,
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        })
        res.end(JSON.stringify(this.freshState()))
        return
      }

      if (url.pathname === '/api/state' && req.method === 'POST') {
        const isMirrored = req.headers['x-house-state-mirror'] === '1'
        if (isMirrored) {
          if (this.onExternalStatePatch) {
            res.writeHead(403, { ...cors, 'Content-Type': 'application/json; charset=utf-8' })
            res.end(JSON.stringify({ ok: false, error: '实时世界网关不接受状态镜像写入' }))
            return
          }
          if (req.headers['x-house-mirror-instance'] !== this.instanceId) {
            res.writeHead(403, { ...cors, 'Content-Type': 'application/json; charset=utf-8' })
            res.end(JSON.stringify({ ok: false, error: '镜像目标实例不匹配' }))
            return
          }
        }
        const body = await readJsonBody(req)
        if (this.onExternalStatePatch) {
          const result = this.onExternalStatePatch(body)
          if (!result.ok) {
            res.writeHead(result.status ?? 400, { ...cors, 'Content-Type': 'application/json; charset=utf-8' })
            res.end(JSON.stringify({ ok: false, error: result.error }))
            return
          }
          res.writeHead(200, { ...cors, 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true, state: this.freshState(), clients: this.sseClients.size }))
          return
        }
        const sceneId = typeof body.scene === 'string' ? body.scene : this.state.scene
        const scene = scanScenes(this.scanOptions()).scenes.find(s => s.id === (sceneId ?? ''))
        const switched = sceneId !== (this.state.scene ?? '') && sceneId !== undefined
        const spot = typeof body.spot === 'string' ? body.spot : switched ? scene?.defaultSpot : this.state.spot
        const manifestSpot = scene?.spots.find(s => s.id === spot)
        if ((body.scene !== undefined && (typeof body.scene !== 'string' || !scene)) ||
            (typeof body.spot === 'string' && !manifestSpot && (sceneId || this.state.scene))) {
          res.writeHead(400, { ...cors, 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: false, error: '场景或点位无效' }))
          return
        }
        const outfit = this.onExternalPatch?.(body)
        if (outfit === null) {
          res.writeHead(400, { ...cors, 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: false, error: 'Invalid outfit or scheme' }))
          return
        }
        const nowIso = new Date().toISOString()
        const transientSay = typeof body.say === 'string' && body.say.trim() ? body.say.trim() : undefined
        const transientAct = typeof body.act === 'string' && body.act.trim() ? body.act.trim() : undefined
        const bedPose = body.bedPose === 'sit' || body.bedPose === 'lie' || body.bedPose === 'sleep'
          ? body.bedPose
          : !switched && spot === this.state.spot ? this.state.bedPose : undefined
        const outfitChanged = typeof body.outfit === 'string' && body.outfit !== this.state.outfit
        const figureScheme = typeof body.figureScheme === 'string' && body.figureScheme.trim()
          ? body.figureScheme.trim()
          : outfitChanged
            ? undefined
            : this.state.figureScheme
        const next: HouseLivePayload = {
          ...this.state,
          mode: body.mode === 'demo' ? 'demo' : 'live',
          scene: sceneId,
          sceneUnavailable: undefined,
          spot,
          bedPose: spot && supportsBedPose(scene, spot) ? bedPose : undefined,
          ...(manifestSpot && (switched || body.spot !== undefined) ? { room: manifestSpot.room ?? '' }
            : typeof body.room === 'string' ? { room: body.room } : {}),
          ...(typeof body.activity === 'string' ? { activity: body.activity } : switched ? { activity: '' } : {}),
          ...(typeof body.emoji === 'string' ? { emoji: body.emoji } : {}),
          ...(outfit ? { outfit: outfit.outfit } : typeof body.outfit === 'string' ? { outfit: body.outfit } : {}),
          figureScheme: outfit ? outfit.scheme : figureScheme,
          ...(body.weather === 'rain' || body.weather === 'clear' ? { weather: body.weather } : {}),
          ...(typeof body.weatherDesc === 'string' ? { weatherDesc: body.weatherDesc } : {}),
          ...(typeof body.studyNote === 'string' ? { studyNote: body.studyNote } : {}),
          since: typeof body.since === 'string' ? body.since : switched ? nowIso : this.state.since ?? nowIso,
          updatedAt: nowIso,
        }
        this.publish(next, { say: transientSay, act: transientAct })
        res.writeHead(200, { ...cors, 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ ok: true, state: this.freshState(), clients: this.sseClients.size }))
        return
      }

      if (url.pathname === '/api/demo' && req.method === 'POST') {
        const result = this.requestDemo()
        res.writeHead(result.status, { ...cors, 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify(result.body))
        return
      }

      if (req.method === 'GET' && url.pathname === '/docs/creator-kit.zip') {
        const { bytes, filename } = buildCreatorKitZip()
        res.writeHead(200, {
          ...cors, 'Content-Type': 'application/zip', 'Cache-Control': 'no-store',
          'Content-Disposition': 'attachment; filename="' + filename + '"',
        }).end(bytes)
        return
      }
      const doc = creatorDocAsset(url.pathname)
      const target = req.method === 'GET' && (doc
        ?? resolveHousePagePath(this.houseDir, req.url ?? '/')
        ?? (url.pathname === '/docs/creating.html' ? resolvePackAsset(CREATOR_DOC_ROOT, 'creating.html') : null))
      if (!target || (!doc && (!isContainedWorldAsset(this.houseDir, req.url ?? '/', target)
        || isPathInExtraWorldRoots(this.currentWorldOptions(), target)))) {
        res.writeHead(404, cors).end()
        return
      }
      const bytes = await readFile(target)
      res.writeHead(200, {
        ...cors,
        'Content-Type': doc
          ? 'text/plain; charset=utf-8'
          : (HOUSE_MIME_TYPES[extname(target).toLowerCase()] ?? 'application/octet-stream'),
        'Cache-Control': 'no-cache',
      })
      res.end(bytes)
    } catch (err) {
      res.writeHead(400, { ...cors, 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }))
    }
  }
}
