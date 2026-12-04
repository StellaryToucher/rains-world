import type { WebUiPanelContext } from 'cortico/web/shared/client-panel.ts'
import type { PetAppearance } from '../pet-appearance.ts'
import type { HouseLivePayload } from '../server.ts'
// The standalone entry points are JavaScript modules shared with the bundle.
// @ts-expect-error JavaScript runtime module.
import { mountSandbox } from '../../web/js/main.js'
// @ts-expect-error JavaScript runtime module.
import { mountVisit } from '../../web/js/visit/main.js'
// @ts-expect-error JavaScript runtime module.
import * as runtimeEnv from '../../web/js/core/runtime-env.js'
// @ts-expect-error JavaScript runtime module.
import { viewAssetUrl } from '../../web/js/core/view-asset-url.js'
// @ts-expect-error Asset contents loaded by esbuild.
import sandboxPage from '../../web/index.html'
// @ts-expect-error Asset contents loaded by esbuild.
import visitPage from '../../web/js/visit/index.html'
// @ts-expect-error JavaScript runtime module.
import { createPanelDraco, DRACOLoader } from './panel-draco.js'
// @ts-expect-error Vendored Three.js.
import * as THREE from '../../web/vendor/three/three.module.js'
// @ts-expect-error JavaScript runtime module.
import * as worldSdk from '../../web/js/world-map/world-sdk.js'
// @ts-expect-error JavaScript runtime module.
import * as genericSceneAdapter from '../../web/js/scenes/generic-scene-adapter.js'
// @ts-expect-error Vendored Three.js.
import * as orbit from '../../web/vendor/three/addons/controls/OrbitControls.js'
// @ts-expect-error Vendored Three.js.
import * as gltf from '../../web/vendor/three/addons/loaders/GLTFLoader.js'
// @ts-expect-error JavaScript runtime module.
import * as draco from './panel-draco.js'
// @ts-expect-error Vendored Three.js.
import * as room from '../../web/vendor/three/addons/environments/RoomEnvironment.js'
// @ts-expect-error Vendored Three.js.
import * as rounded from '../../web/vendor/three/addons/geometries/RoundedBoxGeometry.js'
// @ts-expect-error Vendored Three.js.
import * as buffers from '../../web/vendor/three/addons/utils/BufferGeometryUtils.js'
// @ts-expect-error Vendored Three.js.
import * as skeleton from '../../web/vendor/three/addons/utils/SkeletonUtils.js'
// @ts-expect-error JavaScript runtime module.
import * as meshopt from './panel-meshopt.js'

// @ts-expect-error JavaScript runtime module.
import * as worldManifests from '../../web/js/world-map/world-manifests.js'

const { createStageScope, panelAssetUrl, setEmbeddedRuntime } = runtimeEnv

interface ViewState {
  online: boolean
  gatewayUrl: string | null
  title: string
  location: string
  liveState: HouseLivePayload
  petAppearance: PetAppearance
}
interface ViewApiResponse { status: number; body: unknown }
type Mode = 'sandbox' | 'visit'
type Scope = ReturnType<typeof createStageScope>

const runtime = {
  THREE, worldSdk, genericSceneAdapter, runtimeEnv, worldManifests, assetFetch: (path: string | URL, init?: RequestInit) => fetch(panelAssetUrl(path), init),
  addons: {
    'three/addons/controls/OrbitControls.js': orbit,
    'three/addons/loaders/GLTFLoader.js': gltf,
    'three/addons/loaders/DRACOLoader.js': draco,
    'three/addons/environments/RoomEnvironment.js': room,
    'three/addons/geometries/RoundedBoxGeometry.js': rounded,
    'three/addons/utils/BufferGeometryUtils.js': buffers,
    'three/addons/utils/SkeletonUtils.js': skeleton,
    'three/addons/libs/meshopt_decoder.module.js': meshopt,
  },
}

function content(mode: Mode) {
  const page = (mode === 'visit' ? visitPage : sandboxPage) as string
  // The two packaged pages own their markup. Their standalone scripts and
  // import maps are never inserted in the console document.
  const body = /<body\b[^>]*>([\s\S]*?)<\/body>/.exec(page)?.[1]
  if (body === undefined) throw new Error('House view markup missing')
  const template = document.createElement('template')
  template.innerHTML = body.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
  // The standalone helper iframe has no role in the console. The sandboxed
  // figure frame uses the verified Desktop Pet origin separately.
  template.content.querySelector('#visitPetFrame')?.remove()
  for (const anchor of template.content.querySelectorAll('a[href^="./docs/"]')) {
    anchor.setAttribute('href', panelAssetUrl(anchor.getAttribute('href')!))
  }
  return template.content
}

async function loadStyle(shadow: ShadowRoot, path: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const link = document.createElement('link')
  link.rel = 'stylesheet'
  link.href = viewAssetUrl(path)
  await new Promise<void>((done, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    link.onload = () => { signal.removeEventListener('abort', abort); done() }
    link.onerror = () => { signal.removeEventListener('abort', abort); reject(new Error('House stylesheet unavailable')) }
    shadow.append(link)
  })
}

export async function mountView(ctx: WebUiPanelContext): Promise<void> {
  const { ui, signal } = ctx
  const stage = ui.h('div', 'house-view-stage')
  stage.setAttribute('aria-label', ctx.language === 'en' ? '3D World' : '3D 世界')
  const shadow = stage.attachShadow({ mode: 'open' })
  const panelLife = new AbortController()
  const fallbackSlot = document.createElement('slot')
  fallbackSlot.name = 'fallback'
  ctx.root.append(stage)

  let scope: Scope | undefined
  let state: ViewState | undefined
  let sequence = 0
  let pseudo = false
  let pendingMode: Mode = 'sandbox'
  let pendingParams = new URLSearchParams()
  let styles: Promise<void> | undefined
  let petBannerDismissed = false
  const en = ctx.language === 'en'
  const changes = new EventTarget()
  type KeyboardLockNavigator = Navigator & {
    keyboard?: { lock?(keys?: string[]): Promise<void>; unlock?(): void }
  }
  const lockEscape = () => { void (navigator as KeyboardLockNavigator).keyboard?.lock?.(['Escape']).catch(() => {}) }
  const unlockEscape = () => { try { (navigator as KeyboardLockNavigator).keyboard?.unlock?.() } catch { /* Optional API. */ } }
  const syncEscapeLock = () => {
    if (document.fullscreenElement === stage && pendingMode === 'visit') lockEscape()
    else unlockEscape()
  }
  const isFullscreen = () => document.fullscreenElement === stage || pseudo
  function setPseudo(active: boolean) {
    pseudo = active
    stage.classList.toggle('is-pseudo-fullscreen', active)
    changes.dispatchEvent(new Event('change'))
  }
  async function toggleFullscreen() {
    if (document.fullscreenElement === stage) {
      unlockEscape()
      await document.exitFullscreen().catch(() => {})
    } else if (pseudo) {
      setPseudo(false)
    } else {
      try {
        await stage.requestFullscreen()
        syncEscapeLock()
      } catch {
        if (!panelLife.signal.aborted) setPseudo(true)
      }
    }
  }
  document.addEventListener('fullscreenchange', () => {
    syncEscapeLock()
    changes.dispatchEvent(new Event('change'))
  }, { signal: panelLife.signal })
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !pseudo || document.pointerLockElement || pendingMode === 'visit') return
    setPseudo(false)
  }, { signal: panelLife.signal })

  function dispose() {
    if (panelLife.signal.aborted) return
    ++sequence
    panelLife.abort()
    scope?.dispose()
    scope = undefined
    unlockEscape()
    if (document.fullscreenElement === stage) void document.exitFullscreen().catch(() => {})
    setPseudo(false)
    stage.remove()
  }
  ctx.own({ dispose })
  signal.addEventListener('abort', dispose, { once: true })

  async function start(mode: Mode, params: URLSearchParams, refreshState = false) {
    if (panelLife.signal.aborted || signal.aborted) return
    const token = ++sequence
    pendingMode = mode
    pendingParams = new URLSearchParams(params)
    syncEscapeLock()
    scope?.dispose()
    scope = undefined
    shadow.querySelector('.rw-stage-root')?.remove()
    stage.replaceChildren()

    try {
      if (!state || refreshState) state = await ctx.invoke<ViewState>('state')
      else if (!state.petAppearance?.connected) {
        try {
          const refreshed = await ctx.invoke<PetAppearance>('petAppearance')
          if (token !== sequence) return
          if (refreshed && typeof refreshed.connected === 'boolean') state.petAppearance = refreshed
        } catch (err) {
          console.warn('[cortico-house] failed to refresh Desktop Pet appearance', err)
        }
      }
      if (token !== sequence) return
      if (!state.online) throw new Error(en ? 'The 3D world is still starting.' : '3D 世界正在启动，请稍后重试。')
      stage.setAttribute('aria-label', state.title)
      if (!styles) {
        const scoped = document.createElement('style')
        scoped.textContent = [
          '.rw-stage-root{position:absolute;inset:0;overflow:hidden;container-type:size;background:#0b1020}',
          '.rw-pet-banner{position:absolute;top:14px;left:50%;transform:translateX(-50%);z-index:25;display:flex;align-items:center;gap:10px;max-width:calc(100% - 28px);padding:8px 12px;border-radius:10px;background:rgba(15,23,42,.86);border:1px solid rgba(148,163,184,.35);color:#f1f5f9;font-size:12px;line-height:1.4;backdrop-filter:blur(8px);box-shadow:0 8px 24px rgba(0,0,0,.35)}',
          '.rw-pet-banner[hidden]{display:none}',
          '.rw-pet-banner-btn{appearance:none;border:1px solid rgba(148,163,184,.45);background:rgba(255,255,255,.12);color:#fff;border-radius:6px;padding:3px 9px;font-size:12px;cursor:pointer;white-space:nowrap}',
          '.rw-pet-banner-btn:hover:not(:disabled){background:rgba(255,255,255,.22)}',
          '.rw-pet-banner-btn:disabled{opacity:.6;cursor:default}',
          '.rw-pet-banner-close{appearance:none;border:0;background:transparent;color:#cbd5e1;font-size:15px;line-height:1;padding:0 4px;cursor:pointer}',
          '.rw-pet-banner-close:hover{color:#fff}',
        ].join('')
        shadow.replaceChildren(scoped, fallbackSlot)
        styles = (async () => {
          await loadStyle(shadow, 'styles/house.css', panelLife.signal)
          await loadStyle(shadow, 'styles/visit.css', panelLife.signal)
        })().catch(error => { styles = undefined; throw error })
      }
      await styles
      if (token !== sequence) return
      const root = ui.h('div', mode === 'visit' ? 'rw-stage-root visit-page' : 'rw-stage-root')
      root.dataset.mode = mode
      root.lang = ctx.language
      root.append(content(mode))

      const defaultPetMsg = en
        ? 'Desktop Pet is not connected. Start Desktop Pet to show your companion.'
        : '未连接到桌宠形象服务，请确认桌宠已启动。'
      const petBanner = ui.h('div', 'rw-pet-banner')
      petBanner.setAttribute('role', 'status')
      const petMsg = ui.h('span', null, defaultPetMsg)
      const petRetryBtn = ui.h('button', 'rw-pet-banner-btn', en ? 'Reconnect' : '重新连接')
      petRetryBtn.type = 'button'
      const petCloseBtn = ui.h('button', 'rw-pet-banner-close', '×')
      petCloseBtn.type = 'button'
      petCloseBtn.setAttribute('aria-label', en ? 'Dismiss' : '关闭提示')
      petBanner.append(petMsg, petRetryBtn, petCloseBtn)
      const syncPetBanner = (appearance?: PetAppearance, errorText?: string) => {
        if (appearance?.connected) {
          petBannerDismissed = false
          petBanner.hidden = true
          return
        }
        if (errorText) petMsg.textContent = errorText
        else if (!petMsg.textContent) petMsg.textContent = defaultPetMsg
        petBanner.hidden = petBannerDismissed
      }
      syncPetBanner(state.petAppearance)
      root.append(petBanner)
      shadow.append(root)

      const fetchPetAppearance = async (): Promise<PetAppearance> => {
        env.checkActive()
        const next = await ctx.invoke<PetAppearance>('petAppearance')
        env.checkActive()
        if (next && typeof next.connected === 'boolean') {
          if (state) state.petAppearance = next
          env.petAppearance = next
          syncPetBanner(next)
        }
        return next
      }

      const env: Scope = createStageScope({
        domRoot: shadow,
        stageEl: root,
        language: ctx.language,
        petAppearance: state.petAppearance,
        refreshPetAppearance: fetchPetAppearance,
        openStream: ctx.stream.bind(ctx),
        async apiFetch(path: string, init?: RequestInit) {
          const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
          const method = init?.method ?? 'GET'
          env.checkActive()
          init?.signal?.throwIfAborted()
          const result = await ctx.invoke<ViewApiResponse>('api', [{ method, path, body }])
          env.checkActive()
          init?.signal?.throwIfAborted()
          return Response.json(result.body, { status: result.status })
        },
        isFullscreen,
        toggleFullscreen,
        onFullscreenChange(callback: EventListener) { changes.addEventListener('change', callback, { signal: env.signal }) },
        getSearchParams: () => new URLSearchParams(pendingParams),
        replaceSearchParams: (next: URLSearchParams) => { pendingParams = new URLSearchParams(next) },
        reload: () => { void start(pendingMode, pendingParams, true) },
        navigateMode: (next: Mode, nextParams: URLSearchParams) => { void start(next, nextParams) },
        createDracoLoader: (manager: unknown) => new DRACOLoader(manager),
      })

      petCloseBtn.addEventListener('click', () => {
        petBannerDismissed = true
        petBanner.hidden = true
      }, { signal: env.signal })
      petRetryBtn.addEventListener('click', () => {
        if (petRetryBtn.disabled) return
        petBannerDismissed = false
        petRetryBtn.disabled = true
        petRetryBtn.textContent = en ? 'Connecting…' : '连接中…'
        void fetchPetAppearance().then(next => {
          if (env.signal.aborted) return
          if (next?.connected) {
            void start(pendingMode, pendingParams, false)
            return
          }
          syncPetBanner(next, en
            ? 'Desktop Pet is still offline. Launch Desktop Pet and retry.'
            : '仍未检测到运行中的桌宠，请先启动桌宠后重试。')
        }, err => {
          if (env.signal.aborted) return
          console.warn('[cortico-house] Desktop Pet appearance reconnect failed', err)
          syncPetBanner(undefined, en
            ? `Failed to connect to Desktop Pet: ${err instanceof Error ? err.message : String(err)}`
            : `连接桌宠形象服务失败：${err instanceof Error ? err.message : String(err)}`)
        }).finally(() => {
          if (!env.signal.aborted) {
            petRetryBtn.disabled = false
            petRetryBtn.textContent = en ? 'Reconnect' : '重新连接'
          }
        })
      }, { signal: env.signal })
      // Electron's intercepted HTTP loader can drop the Worker referrer.
      env.decodeDraco = createPanelDraco(env.signal, { preferMainThread: /\bElectron\//.test(navigator.userAgent) })
      scope = env
      setEmbeddedRuntime(env)
      Object.assign(globalThis, { __rainsWorldRuntime: runtime })
      await (mode === 'visit' ? mountVisit(env) : mountSandbox(env))
    } catch (error) {
      if (token !== sequence || panelLife.signal.aborted) return
      scope?.dispose()
      scope = undefined
      shadow.querySelector('.rw-stage-root')?.remove()
      if (!fallbackSlot.isConnected) shadow.append(fallbackSlot)
      const fallback = ui.h('div', 'house-view-fallback')
      fallback.slot = 'fallback'
      const card = ui.h('div', 'house-view-fallback-card')
      card.append(ui.h('p', null, error instanceof Error ? error.message : String(error)),
        ui.button(ctx.language === 'en' ? 'Retry' : '重试连接', {
          size: 'sm', variant: 'primary', onClick: () => { void start(pendingMode, pendingParams, true) },
        }))
      fallback.append(card)
      stage.replaceChildren(fallback)
    }
  }
  await start('sandbox', new URLSearchParams({ map: '', nointro: '' }))
}
