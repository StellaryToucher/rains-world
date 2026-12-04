import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { WorldMapThemeId } from './config.ts'
import type { HouseLivePayload } from './server.ts'

export const BROWSER_MISSING_MESSAGE = '找不到系统 Edge / Chrome / Chromium 浏览器，无法后台拍摄 3D 截图（不影响 3D 世界展示与日常对话互动）。'

export interface HouseLookRequest {
  theme: WorldMapThemeId
  scene: string
  spot: string
  plot?: string
  view: 'map' | 'scene'
  zoom: 'near' | 'district' | 'overview'
  caption: string
  hour: number
  outfit?: string
  figureScheme?: string
  bedPose?: HouseLivePayload['bedPose']
  petPosture?: HouseLivePayload['petPosture']
  weather: 'clear' | 'rain'
}

export const HOUSE_LOOK_CAPTURE_CONFIG = {
  width: 960,
  height: 640,
  deviceScaleFactor: 2,
  jpegQuality: 92,
  maxBytes: 4 * 1024 * 1024,
} as const

const STRIPPED_BROWSER_ENV_KEYS = new Set([
  '__compat_layer',
  'electron_run_as_node',
  'node_options',
  'node_use_env_proxy',
  'http_proxy',
  'https_proxy',
  'all_proxy',
])

/** Builds sanitized args and env so Coopanion's Electron/proxy/Windows compat shims do not trigger Edge relaunch. */
export function buildBrowserLaunchOptions(
  profile: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): { args: string[]; env: NodeJS.ProcessEnv } {
  const cleanEnv: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && !STRIPPED_BROWSER_ENV_KEYS.has(key.toLowerCase())) {
      cleanEnv[key] = value
    }
  }
  const args = [
    '--headless=new', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--no-proxy-server',
    '--enable-webgl', '--ignore-gpu-blocklist', '--mute-audio',
    ...(platform === 'win32' ? ['--edge-skip-compat-layer-relaunch'] : []),
    'about:blank',
  ]
  return { args, env: cleanEnv }
}

function browserPath(): string | undefined {
  if (process.platform === 'win32') {
    const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]
    const browsers = ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe']
    return roots.flatMap(root => root ? browsers.map(relative => join(root, relative)) : []).find(existsSync)
  }
  return [
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome',
  ].find(existsSync)
}

type Message = {
  id?: number
  result?: unknown
  error?: { message?: string }
  method?: string
  sessionId?: string
  params?: { requestId?: string; request?: { url: string; method: string } }
}

async function connect(endpoint: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const socket = new WebSocket(endpoint)
  let sequence = 0
  const pending = new Map<number, (message: Message) => void>()
  const failPending = (message: string) => {
    for (const reply of pending.values()) reply({ error: { message } })
    pending.clear()
  }
  const onAbort = () => failPending('截图已取消或超时')
  signal.addEventListener('abort', onAbort, { once: true })
  socket.addEventListener('close', () => failPending('渲染进程已关闭'))
  try {
    await new Promise<void>((resolve, reject) => {
      const abort = () => { socket.close(); reject(signal.reason) }
      signal.addEventListener('abort', abort, { once: true })
      const finish = () => signal.removeEventListener('abort', abort)
      socket.addEventListener('open', () => { finish(); resolve() }, { once: true })
      socket.addEventListener('error', () => { finish(); reject(new Error('无法连接独立渲染进程')) }, { once: true })
    })
  } catch (error) {
    signal.removeEventListener('abort', onAbort)
    throw error
  }

  let onEvent: (message: Message) => void = () => {}
  socket.addEventListener('message', event => {
    const message = JSON.parse(String(event.data)) as Message
    if (message.id !== undefined) {
      const reply = pending.get(message.id)
      pending.delete(message.id)
      reply?.(message)
    } else {
      onEvent(message)
    }
  })
  async function send<T = unknown>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> {
    signal.throwIfAborted()
    if (socket.readyState !== WebSocket.OPEN) throw new Error('渲染进程已关闭')
    const id = ++sequence
    return new Promise((resolve, reject) => {
      pending.set(id, message => {
        if (message.error) reject(new Error(message.error.message || method))
        else resolve(message.result as T)
      })
      socket.send(JSON.stringify({ id, method, params, sessionId }))
    })
  }
  return {
    send,
    onEvent(listener: (message: Message) => void) { onEvent = listener },
    closeBrowser() {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id: ++sequence, method: 'Browser.close' }))
    },
    dispose() {
      signal.removeEventListener('abort', onAbort)
      socket.close()
    },
  }
}

/** Uses a disposable browser profile and only reads resources from the current House gateway. */
export async function captureHouseLook(gatewayUrl: string, request: HouseLookRequest, parentSignal: AbortSignal): Promise<Buffer> {
  const url = new URL(gatewayUrl)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port) throw new Error('截图需要本机世界网关')
  const browser = browserPath()
  if (!browser) throw new Error(BROWSER_MISSING_MESSAGE)
  const signal = AbortSignal.any([parentSignal, AbortSignal.timeout(22_000)])
  signal.throwIfAborted()
  const profile = await mkdtemp(join(tmpdir(), 'cortico-house-look-'))
  const launch = buildBrowserLaunchOptions(profile)
  let client: Awaited<ReturnType<typeof connect>> | undefined
  const child = spawn(browser, launch.args, { windowsHide: true, stdio: 'ignore', env: launch.env })
  let spawnError: Error | undefined
  child.on('error', error => { spawnError = error })
  try {
    let endpoint: string | undefined
    while (!endpoint) {
      signal.throwIfAborted()
      if (spawnError || child.exitCode !== null) throw spawnError ?? new Error('后台浏览器提前退出')
      const portFile = await readFile(join(profile, 'DevToolsActivePort'), 'utf8').catch(() => '')
      const [port, socketPath] = portFile.trim().split(/\r?\n/u)
      if (port && /^\d+$/u.test(port) && Number(port) > 0 && Number(port) < 65536 && socketPath && /^\/devtools\/browser\/[a-z0-9-]+$/iu.test(socketPath)) {
        endpoint = `ws://127.0.0.1:${port}${socketPath}`
      } else {
        await delay(80, undefined, { signal })
      }
    }
    client = await connect(endpoint, signal)
    const { targetInfos } = await client.send<{ targetInfos: Array<{ type: string; url: string; targetId: string }> }>('Target.getTargets')
    const page = targetInfos.find(target => target.type === 'page' && target.url === 'about:blank')
    if (!page) throw new Error('后台渲染页不可用')
    const { sessionId } = await client.send<{ sessionId: string }>('Target.attachToTarget', { targetId: page.targetId, flatten: true })
    const send = <T = unknown>(method: string, params: Record<string, unknown> = {}) => client!.send<T>(method, params, sessionId)

    client.onEvent(message => {
      if (message.sessionId !== sessionId || message.method !== 'Fetch.requestPaused') return
      const requestId = message.params?.requestId
      const resource = message.params?.request
      if (!requestId || !resource) return
      const local = resource.method === 'GET' && (resource.url.startsWith(url.origin + '/') || /^(data:|blob:)/u.test(resource.url))
      void (local ? send('Fetch.continueRequest', { requestId }) :
        send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })).catch(() => {})
    })
    await send('Page.enable')
    await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
    await send('Emulation.setDeviceMetricsOverride', {
      width: HOUSE_LOOK_CAPTURE_CONFIG.width,
      height: HOUSE_LOOK_CAPTURE_CONFIG.height,
      deviceScaleFactor: HOUSE_LOOK_CAPTURE_CONFIG.deviceScaleFactor,
      mobile: false,
    })
    await send('Page.addScriptToEvaluateOnNewDocument', {
      source: `if (window === window.top && location.origin === ${JSON.stringify(url.origin)}) Object.defineProperty(globalThis, '__houseLookRequest', { value: Object.freeze(${JSON.stringify(request)}) })`,
    })
    url.search = new URLSearchParams({ shot: '1', embed: '1', ...(request.scene ? { scene: request.scene, spot: request.spot } : {}) }).toString()
    const navigation = await send<{ errorText?: string }>('Page.navigate', { url: url.href })
    if (navigation.errorText) throw new Error(navigation.errorText)
    while (true) {
      const frame = await send<{ result: { value?: { ready?: boolean; error?: string } } }>('Runtime.evaluate', {
        expression: 'globalThis.__houseLookResult', returnByValue: true,
      }).then(result => result.result.value, () => undefined)
      if (frame?.error) throw new Error(frame.error)
      if (frame?.ready) break
      await delay(100, undefined, { signal })
    }
    const { data } = await send<{ data: string }>('Page.captureScreenshot', {
      format: 'jpeg',
      quality: HOUSE_LOOK_CAPTURE_CONFIG.jpegQuality,
      fromSurface: true,
    })
    const image = Buffer.from(data, 'base64')
    if (image.length < 1000 || image.length > HOUSE_LOOK_CAPTURE_CONFIG.maxBytes || image[0] !== 0xff || image[1] !== 0xd8) {
      throw new Error('后台渲染未返回有效的 JPEG')
    }
    return image
  } finally {
    try { client?.closeBrowser() } catch { /* process may already be exiting */ }
    for (let i = 0; child.pid && child.exitCode === null && child.signalCode === null && i < 12; i++) await delay(80)
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill()
    client?.dispose()
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
  }
}
