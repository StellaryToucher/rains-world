import type { WebUiClientBundle, WebUiPanelContext } from 'cortico/web/shared/client-panel.ts'
import './style.css'
import { mountView } from './native-view.ts'

interface SceneCard {
  id: string
  name: string
  spotCount: number
  roomCount?: number
  capabilities: { dayNight: boolean; weather: string[] }
  source: 'builtin' | 'house' | 'configured' | 'installed'
  removable: boolean
  hasScripts: boolean
  trustedScript: boolean
  thumbUrl: string | null
  mapPlot: string | null
  mapDistrict: string | null
}

interface SceneState {
  botName: string
  creatorDocsUrl: string | null
  installDir: string
  activeScene: string
  residentLabel: string
  defaultScene: string
  effectiveDefaultScene: string
  gatewayUrl: string | null
  mapTheme: string
  mapName: string
  scenes: SceneCard[]
  problems: string[]
}

interface WorldCard {
  id: string
  name: string
  about?: string
  districtCount: number
  plotCount: number
  walkNodeCount: number
  spotCount?: number
  liveable?: boolean
  modelFile: string
  thumb: string | null
  source: 'house' | 'builtin' | 'installed'
  builtin: boolean
  pureData: boolean
  hasScripts?: boolean
  trusted?: boolean
  scriptFiles?: string[]
  exportable: boolean
  removable: boolean
}

interface WorldState {
  installDir: string
  creatorDocsUrl: string | null
  activeMapTheme: string
  defaultMapTheme: string
  effectiveDefaultMapTheme: string
  gatewayUrl: string | null
  worlds: WorldCard[]
  problems: string[]
}

interface LibraryState {
  worlds: WorldState
  scenes: SceneState
}

interface CatalogPack {
  id: string
  kind?: 'world' | 'scene'
  name: string
  summary: string
  sizeBytes: number
  version?: string
  hasScripts: boolean
  spotCount?: number
  roomCount?: number
  plotCount?: number
  districtCount?: number
  liveable?: boolean
  thumbUrl: string | null
  source: 'bundled' | 'remote'
  group?: string
  recommended?: boolean
  installed: boolean
}

interface PackCatalogResult {
  bundled: CatalogPack[]
  worlds: CatalogPack[]
  scenes: CatalogPack[]
  remote: CatalogPack[]
  remoteConfigured: boolean
  remoteError: string | null
}

interface SceneImportReview {
  sha256Verified?: boolean
  token: string
  packs: Array<{
    id: string; name: string; spotCount: number; roomCount: number
    installed: string | null; protectedCollision: boolean; hasScripts: boolean; scriptFiles: string[]; thumb: string | null
  }>
  problems: Array<{ dir: string; reason: string }>
}

interface WorldImportReview {
  sha256Verified?: boolean
  token: string
  packs: Array<Pick<WorldCard, 'id' | 'name' | 'districtCount' | 'plotCount' | 'walkNodeCount' | 'modelFile' | 'thumb' | 'spotCount' | 'liveable'> & {
    installed: string | null
    protectedCollision: boolean
    hasScripts: boolean
    scriptFiles: string[]
  }>
  problems: Array<{ dir: string; reason: string }>
}

function isLibraryState(value: unknown): value is LibraryState {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<LibraryState>
  return Boolean(
    candidate.worlds && Array.isArray(candidate.worlds.worlds)
    && candidate.scenes && Array.isArray(candidate.scenes.scenes),
  )
}

type StagedAutoResult =
  | { kind: 'world'; review: WorldImportReview }
  | { kind: 'scene'; review: SceneImportReview }

type LibraryTab = 'worlds' | 'scenes'
type UploadFile = { file: File; path: string }
const UPLOAD_MAX = 40 * 1024 * 1024
const UPLOAD_FILE_MAX = 16 * 1024 * 1024
const UPLOAD_MAX_ENTRIES = 512

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 1 : 2)} MB`
}

function base64File(file: File, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const reader = new FileReader()
    const cancel = () => reader.abort()
    signal.addEventListener('abort', cancel, { once: true })
    reader.onloadend = () => {
      signal.removeEventListener('abort', cancel)
      if (typeof reader.result === 'string') resolve(reader.result.slice(reader.result.indexOf(',') + 1))
      else reject(reader.error ?? signal.reason ?? new Error(file.name))
    }
    reader.readAsDataURL(file)
  })
}

async function readDroppedFiles(
  entries: readonly FileSystemEntry[], signal: AbortSignal, limitMessage: string,
): Promise<UploadFile[]> {
  const files: UploadFile[] = []
  let total = 0
  async function read(entry: FileSystemEntry) {
    signal.throwIfAborted()
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject))
      total += file.size
      if (files.length >= UPLOAD_MAX_ENTRIES || total > UPLOAD_MAX || file.size > UPLOAD_FILE_MAX) {
        throw new Error(limitMessage)
      }
      files.push({ file, path: entry.fullPath.replace(/^\//, '') })
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader()
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
        if (!batch.length) break
        for (const child of batch) await read(child)
      }
    }
  }
  for (const entry of entries) await read(entry)
  return files
}

async function mountLibrary(ctx: WebUiPanelContext): Promise<void> {
  const { ui, signal } = ctx
  const chinese = ctx.language === 'zh' || ctx.language === 'zh-Hant'
  const t = (zh: string, en: string) => chinese ? zh : en
  const report = (err: unknown) => ui.toast(err instanceof Error ? err.message : String(err), 'bad')
  const limitMessage = t(
    '文件夹最多 512 个文件，单文件不超过 16 MB，总计不超过 40 MB。',
    'Folders support up to 512 files, 16 MB per file, and 40 MB total.',
  )

  let activeTab: LibraryTab = 'worlds'
  let working = false
  let lastState: LibraryState | null = null
  let lastCatalog: PackCatalogResult | null = null

  const statusBar = ui.h('div', 'house-scenes-status')
  const tabBar = ui.h('div', 'house-library-tabs')
  const tabWorldsBtn = ui.h('button', 'house-library-tab is-active')
  tabWorldsBtn.type = 'button'
  const tabScenesBtn = ui.h('button', 'house-library-tab')
  tabScenesBtn.type = 'button'
  tabBar.append(tabWorldsBtn, tabScenesBtn)

  const guide = ui.h('p', 'house-scenes-guide')
  const warnings = ui.h('div', 'house-scenes-warnings')
  const emptyNote = ui.h('p', 'house-library-empty-note')
  const grid = ui.h('div', 'house-scenes-grid')

  const showcaseWrap = ui.h('section', 'house-showcase-section')
  showcaseWrap.hidden = true
  const showcaseHead = ui.h('div', 'house-showcase-head')
  const showcaseTitle = ui.h('div', 'house-showcase-title')
  const showcaseHeading = ui.h('h3', null, '')
  const showcaseSub = ui.h('p', 'house-showcase-sub', '')
  showcaseTitle.append(showcaseHeading, showcaseSub)
  const refreshCatalogBtn = ui.button(t('刷新资源库', 'Refresh'), { size: 'sm', onClick: () => { void loadCatalog(true) } })
  showcaseHead.append(showcaseTitle, refreshCatalogBtn)
  const showcaseNotice = ui.h('div', 'house-showcase-notice')
  const showcaseGrid = ui.h('div', 'house-scenes-grid')
  showcaseWrap.append(showcaseHead, showcaseNotice, showcaseGrid)

  const sheet = ui.sheet({ title: t('世界与房子', 'Worlds & Houses') })
  sheet.body.append(statusBar, tabBar, guide, warnings, emptyNote, grid, showcaseWrap)
  ctx.root.append(sheet.el)

  tabWorldsBtn.addEventListener('click', () => switchTab('worlds'), { signal })
  tabScenesBtn.addEventListener('click', () => switchTab('scenes'), { signal })

  const wrapFiles = (files: File[]) => files.map(file => ({ file, path: file.webkitRelativePath || file.name }))

  function stageUploaded(
    load: () => Promise<UploadFile[]>,
    kind: 'zip' | 'files',
    opts?: { guard?: () => boolean; onSuccess?: () => void },
  ): void {
    void action(t('正在检查压缩包内容', 'Inspecting package'), async () => {
      const files = await load()
      if ((opts?.guard && !opts.guard()) || !files.length) return
      let payload
      if (kind === 'zip') {
        const file = files[0]!.file
        if (files.length !== 1 || !/\.zip$/i.test(file.name)) {
          throw new Error(t('请选择单个 .zip 压缩包文件', 'Choose one .zip file'))
        }
        if (file.size > UPLOAD_MAX) throw new Error(t('压缩包大小超过 40 MB 上限', 'ZIP exceeds 40 MB limit'))
        payload = { kind, base64: await base64File(file, signal), preferredKind: activeTab === 'worlds' ? 'world' : 'scene' }
      } else {
        if (files.length > UPLOAD_MAX_ENTRIES || files.some(({ file }) => file.size > UPLOAD_FILE_MAX) ||
            files.reduce((total, { file }) => total + file.size, 0) > UPLOAD_MAX) {
          throw new Error(limitMessage)
        }
        const encoded: { path: string; base64: string }[] = []
        for (const { file, path } of files) encoded.push({ path, base64: await base64File(file, signal) })
        payload = { kind, files: encoded, preferredKind: activeTab === 'worlds' ? 'world' : 'scene' }
      }
      if (opts?.guard && !opts.guard()) return
      const staged = await ctx.invoke<StagedAutoResult>('stageAutoImport', [payload])
      ctx.notifyOnUnmount?.('discardImport', [{ kind: staged.kind, token: staged.review.token }])
      if ((opts?.guard && !opts.guard()) || signal.aborted) {
        discard(staged.kind, staged.review.token)
        return
      }
      opts?.onSuccess?.()
      openStagedReview(staged)
    })
  }

  function bindDropTarget(
    target: HTMLElement,
    opts?: { guard?: () => boolean; onSuccess?: () => void },
  ): void {
    const hasFileDrag = (dt: DataTransfer | null) =>
      Boolean(dt && (Array.from(dt.types ?? []).includes('Files') || (dt.files?.length ?? 0) > 0))
    target.addEventListener('dragover', ev => {
      if (!hasFileDrag(ev.dataTransfer)) return
      ev.preventDefault()
      ev.stopPropagation()
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy'
      target.classList.add('house-import-drop-hover')
    }, { signal })
    target.addEventListener('dragleave', ev => {
      if (ev.relatedTarget instanceof Node && target.contains(ev.relatedTarget)) return
      target.classList.remove('house-import-drop-hover')
    }, { signal })
    target.addEventListener('drop', ev => {
      const transfer = ev.dataTransfer
      if (!hasFileDrag(transfer)) return
      ev.preventDefault()
      ev.stopPropagation()
      target.classList.remove('house-import-drop-hover')
      if (!transfer) return
      const entries = Array.from(transfer.items ?? []).map(item => item.webkitGetAsEntry?.())
        .filter((entry): entry is FileSystemEntry => Boolean(entry))
      const files = wrapFiles(Array.from(transfer.files ?? []))
      if (!entries.length && !files.length) return
      if (entries.some(entry => entry.isDirectory)) {
        stageUploaded(() => readDroppedFiles(entries, signal, limitMessage), 'files', opts)
      } else {
        stageUploaded(async () => files, files.some(({ file }) => /\.zip$/i.test(file.name)) ? 'zip' : 'files', opts)
      }
    }, { signal })
  }

  bindDropTarget(sheet.el)

  function switchTab(next: LibraryTab): void {
    if (activeTab === next) return
    activeTab = next
    if (lastState) render(lastState)
    if (lastCatalog) renderCatalog(lastCatalog)
  }

  async function action(title: string, task: () => Promise<void>): Promise<void> {
    if (working || signal.aborted) return
    working = true
    const busy = ui.busy(title)
    try {
      await task()
    } catch (err) {
      if (!signal.aborted) report(err)
    } finally {
      working = false
      busy.dispose()
    }
  }

  function tile(name: string, id: string, thumb: string | null): HTMLElement {
    const box = ui.h('div', 'house-scene-art')
    const initials = chinese
      ? Array.from(name || id).slice(0, 2).join('')
      : (name || id).split(/[\s-]+/).slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase()
    const emblem = ui.h('span', 'house-scene-emblem', initials || id.slice(0, 2).toUpperCase())
    emblem.setAttribute('aria-hidden', 'true')
    box.append(emblem)
    if (thumb) {
      const image = ui.h('img')
      image.alt = ''
      image.decoding = 'async'
      image.loading = 'lazy'
      image.addEventListener('error', () => image.remove(), { once: true, signal })
      image.src = thumb
      box.append(image)
    }
    return box
  }

  function mapLink(gateway: string, worldId: string, label: string, locateScene?: string) {
    const url = new URL(gateway)
    url.searchParams.set('map', worldId)
    if (locateScene) url.searchParams.set('locateScene', locateScene)
    const link = ui.h('a', 'btn sm', label)
    link.href = url.href
    link.target = '_blank'
    link.rel = 'noopener'
    return link
  }

  function sceneLink(gateway: string, sceneId: string, label: string) {
    const url = new URL(gateway)
    url.searchParams.set('scene', sceneId)
    const link = ui.h('a', 'btn sm', label)
    link.href = url.href
    link.target = '_blank'
    link.rel = 'noopener'
    return link
  }

  function renderWorldStats(world: Pick<WorldCard, 'districtCount' | 'plotCount' | 'spotCount' | 'liveable'>): string {
    const bits: string[] = []
    if (world.liveable && world.spotCount) bits.push(t(`${world.spotCount} 个生活位置`, `${world.spotCount} spots`))
    if (world.districtCount) bits.push(t(`${world.districtCount} 个片区`, `${world.districtCount} areas`))
    if (world.plotCount > 0) bits.push(t(`${world.plotCount} 块可摆空地`, `${world.plotCount} open plots`))
    return bits.join(' · ')
  }

  function appendImportTile(): void {
    const btn = ui.h('button', 'house-scene-card house-scene-import')
    btn.type = 'button'
    btn.append(
      ui.h('span', 'house-import-plus', '+'),
      ui.h('span', null, t('导入本地压缩包 (.zip)', 'Import Local Pack (.zip)')),
      ui.h('small', 'house-import-sub', t('点击选择或直接拖入 .zip / 文件夹', 'Click or drop .zip / folder here')),
    )
    btn.addEventListener('click', () => chooseFiles(), { signal })
    bindDropTarget(btn)
    grid.append(btn)
  }

  function render(state: LibraryState): void {
    if (signal.aborted) return
    lastState = state
    const { worlds: wState, scenes: sState } = state

    tabWorldsBtn.textContent = t(`🌍 世界 (${wState.worlds.length})`, `🌍 Worlds (${wState.worlds.length})`)
    tabScenesBtn.textContent = t(`🏠 房子 (${sState.scenes.length})`, `🏠 Houses (${sState.scenes.length})`)
    tabWorldsBtn.classList.toggle('is-active', activeTab === 'worlds')
    tabScenesBtn.classList.toggle('is-active', activeTab === 'scenes')

    statusBar.replaceChildren(
      ui.h('strong', null, `${t('伙伴此刻在：', 'Companion is in: ')}${sState.residentLabel}`),
    )
    if (sState.gatewayUrl) {
      const open3d = ui.h('a', 'btn sm primary', t('打开 3D 世界', 'Open 3D World'))
      open3d.href = sState.gatewayUrl
      open3d.target = '_blank'
      open3d.rel = 'noopener'
      statusBar.append(open3d)
    }
    statusBar.append(ui.button(t('+ 导入本地压缩包', '+ Import Local Pack'), {
      size: 'sm',
      onClick: () => chooseFiles(),
    }))

    grid.replaceChildren()
    warnings.replaceChildren()
    emptyNote.hidden = true

    if (activeTab === 'worlds') {
      grid.className = 'house-scenes-grid house-worlds-grid'
      guide.textContent = t(
        '世界是一整片可以逛的街区或小岛。点击「让伙伴来这里」就能切换；拖入本地 .zip 压缩包会自动识别是世界还是房子。',
        'Worlds are full neighborhoods or islands to explore. Click to move your companion here, or drop any .zip pack to install automatically.',
      )
      for (const badId of wState.problems) {
        warnings.append(ui.msgline(
          t(`无法读取世界「${badId}」，请检查文件夹里的文件是否完整。`, `Could not load world "${badId}". Please check its files.`),
          true,
        ))
      }

      for (const world of wState.worlds) {
        const isActiveTheme = world.id === wState.activeMapTheme
        const canReturnHome = Boolean(isActiveTheme && world.liveable && sState.activeScene !== '')
        const current = isActiveTheme && !canReturnHome
        const initial = world.id === wState.effectiveDefaultMapTheme
        const card = ui.h('article', `house-scene-card${current ? ' house-scene-current' : ''}`)
        card.dataset.worldId = world.id
        card.append(tile(world.name, world.id, world.thumb))
        const body = ui.h('div', 'house-scene-content')
        body.append(ui.h('h4', null, world.name))
        if (world.about) body.append(ui.h('p', 'house-catalog-summary', world.about))
        const statText = renderWorldStats(world)
        if (statText) body.append(ui.h('div', 'house-scene-stats', statText))

        const badges = ui.h('div', 'house-scene-badges')
        if (current) badges.append(ui.pill(t('当前所在', 'Current'), 'on'))
        if (initial) badges.append(ui.pill(t('默认起始', 'Default')))
        if (world.builtin) badges.append(ui.pill(t('内置', 'Built-in')))
        if (world.liveable && world.plotCount === 0) {
          badges.append(ui.pill(t('自带小家 · 开箱即住', 'Ready to live in'), 'on'))
        } else if (world.plotCount > 0) {
          badges.append(ui.pill(t('带空地 · 可摆房子', 'Open plots for houses')))
        }
        if (world.hasScripts && !world.builtin) {
          badges.append(ui.pill(t('含专属光影动效', 'Custom visuals')))
          if (!world.trusted) badges.append(ui.pill(t('待启用动效', 'Effects paused'), 'off'))
        }
        body.append(badges)

        const actions = ui.h('div', 'house-scene-actions')
        if (wState.gatewayUrl) actions.append(mapLink(wState.gatewayUrl, world.id, t('查看 3D 画面', 'View 3D')))
        if (world.source === 'installed' && world.hasScripts && !world.trusted && world.scriptFiles?.length) {
          actions.append(ui.button(t('启用专属动效', 'Enable effects'), {
            size: 'sm', variant: 'primary', onClick: () => openWorldTrustDrawer(world),
          }))
        }
        const switchBtn = ui.button(
          canReturnHome ? t('让伙伴回这里居住', 'Return companion here') : t('让伙伴来这里', 'Move companion here'),
          {
            size: 'sm', variant: current ? undefined : 'primary', onClick: () => {
              void action(
                canReturnHome ? t('正在回到世界', 'Returning to world') : t('正在切换世界', 'Switching world'),
                async () => {
                  const next = await ctx.invoke<LibraryState>('switchWorld', [world.id])
                  render(next)
                  syncCatalogInstalledState(next)
                  ui.toast(
                    canReturnHome
                      ? t(`伙伴已回到「${world.name}」居住`, `Companion returned to ${world.name}`)
                      : t(`伙伴已来到「${world.name}」`, `Companion moved to ${world.name}`),
                    'ok',
                  )
                  await ctx.refresh()
                },
              )
            },
          },
        )
        switchBtn.disabled = current
        const defaultBtn = ui.button(t('设为默认', 'Set default'), {
          size: 'sm', onClick: () => {
            void action(t('正在保存默认世界', 'Saving default world'), async () => {
              await ctx.setConfig('world:house', { 'worlds.house.defaultMapTheme': world.id })
              render(await ctx.invoke<LibraryState>('state'))
              ui.toast(t(`已将「${world.name}」设为默认世界`, `Set ${world.name} as default world`), 'ok')
              await ctx.refresh()
            })
          },
        })
        defaultBtn.disabled = world.id === wState.defaultMapTheme
        actions.append(switchBtn, defaultBtn)

        if (world.removable) {
          actions.append(ui.button(t('卸载', 'Uninstall'), {
            size: 'sm', variant: 'danger', onClick: () => {
              void (async () => {
                const agreed = await ui.confirm({
                  title: t(`卸载「${world.name}」？`, `Uninstall ${world.name}?`),
                  danger: true,
                  body: t(
                    '如果伙伴当前在这里，会安全回到默认世界，装扮和已有房子都不会丢失。',
                    'If your companion is here, they will return to the default world safely.',
                  ),
                })
                if (!agreed) return
                await action(t('正在卸载世界', 'Uninstalling world'), async () => {
                  const next = await ctx.invoke<LibraryState>('uninstallWorld', [world.id])
                  render(next)
                  syncCatalogInstalledState(next)
                  ui.toast(t('世界已卸载', 'World uninstalled'), 'ok')
                  await ctx.refresh()
                })
              })().catch(report)
            },
          }))
        }
        body.append(actions)
        card.append(body)
        grid.append(card)
      }
      appendImportTile()
    } else {
      grid.className = 'house-scenes-grid'
      guide.textContent = t(
        '房子是独立的小屋或小店，可以让伙伴住进去，也可以摆到带空地的世界里；拖入本地 .zip 压缩包会自动识别安装。',
        'Houses are standalone buildings your companion can live in or place onto worlds with open plots.',
      )
      for (const problem of sState.problems) warnings.append(ui.msgline(problem, true))

      const activeWorld = wState.worlds.find(w => w.id === wState.activeMapTheme)
      const worldHasPlots = Boolean(activeWorld && activeWorld.plotCount > 0)

      if (!sState.scenes.length) {
        emptyNote.hidden = false
        emptyNote.textContent = t(
          `目前还没有额外安装的独立房子。你现在可以直接在「${activeWorld?.name || sState.mapName}」里和伙伴一起生活，或点击下方卡片导入本地 .zip 压缩包。`,
          `No extra standalone houses installed yet. Your companion can live right in ${activeWorld?.name || sState.mapName}, or import a local .zip pack below.`,
        )
      }

      for (const scene of sState.scenes) {
        const active = scene.id === sState.activeScene
        const initial = Boolean(sState.defaultScene) && scene.id === sState.defaultScene
        const card = ui.h('article', `house-scene-card${active ? ' house-scene-current' : ''}`)
        card.dataset.sceneId = scene.id
        card.append(tile(scene.name, scene.id, scene.thumbUrl))
        const body = ui.h('div', 'house-scene-content')
        const stats = [t(`${scene.spotCount} 个互动位置`, `${scene.spotCount} spots`)]
        if (scene.capabilities.dayNight) stats.push(t('昼夜光影', 'Day/night'))
        if (scene.capabilities.weather.includes('rain')) stats.push(t('支持下雨', 'Rain'))
        body.append(ui.h('h4', null, scene.name), ui.h('div', 'house-scene-stats', stats.join(' · ')))

        const badges = ui.h('div', 'house-scene-badges')
        if (active) badges.append(ui.pill(t('当前所在', 'Current'), 'on'))
        if (initial) badges.append(ui.pill(t('默认初始', 'Default')))
        if (scene.hasScripts && scene.trustedScript) badges.append(ui.pill(t('含专属光影动效', 'Custom visuals')))
        body.append(badges)

        const actions = ui.h('div', 'house-scene-actions')
        if (sState.gatewayUrl) {
          const link = worldHasPlots
            ? mapLink(
              sState.gatewayUrl,
              sState.mapTheme,
              scene.mapPlot ? t(`在${sState.mapName}查看`, `View in ${sState.mapName}`) : t(`去${sState.mapName}摆放`, `Place in ${sState.mapName}`),
              scene.id,
            )
            : sceneLink(sState.gatewayUrl, scene.id, t('查看 3D 画面', 'View 3D'))
          if (worldHasPlots && scene.mapPlot) link.title = [scene.mapDistrict, scene.mapPlot].filter(Boolean).join(' · ')
          actions.append(link)
        }
        const activateBtn = ui.button(t('让伙伴住这里', 'Move companion here'), {
          size: 'sm', variant: active ? undefined : 'primary', onClick: () => {
            void action(t('正在切换房子', 'Switching house'), async () => {
              const next = await ctx.invoke<LibraryState>('activateScene', [scene.id])
              render(next)
              ui.toast(t(`伙伴已搬到「${scene.name}」`, `Companion moved to ${scene.name}`), 'ok')
              await ctx.refresh()
            })
          },
        })
        activateBtn.disabled = active
        actions.append(activateBtn)
        if (scene.removable) {
          actions.append(ui.button(t('卸载', 'Uninstall'), {
            size: 'sm', variant: 'danger', onClick: () => {
              void (async () => {
                const agreed = await ui.confirm({
                  title: t(`卸载「${scene.name}」？`, `Uninstall ${scene.name}?`),
                  danger: true,
                  body: active
                    ? t('伙伴将安全回到当前世界里生活，当前装扮会完整保留。', 'Your companion will return to the active world safely and keep their outfit.')
                    : undefined,
                })
                if (!agreed) return
                await action(t('正在卸载房子', 'Uninstalling house'), async () => {
                  const next = await ctx.invoke<LibraryState>('uninstallScene', [scene.id])
                  render(next)
                  syncCatalogInstalledState(next)
                  ui.toast(t('房子已卸载', 'House uninstalled'), 'ok')
                  await ctx.refresh()
                })
              })().catch(report)
            },
          }))
        }
        body.append(actions)
        card.append(body)
        grid.append(card)
      }
      appendImportTile()
    }
  }

  function syncCatalogInstalledState(state: LibraryState): void {
    if (!lastCatalog) return
    const installedScenes = new Set(state.scenes.scenes.map(s => s.id))
    const installedWorlds = new Set(state.worlds.worlds.map(w => w.id))
    for (const item of lastCatalog.bundled) item.installed = installedScenes.has(item.id)
    for (const item of lastCatalog.scenes) item.installed = installedScenes.has(item.id)
    for (const item of lastCatalog.remote) item.installed = installedScenes.has(item.id)
    for (const item of lastCatalog.worlds) item.installed = installedWorlds.has(item.id)
    renderCatalog(lastCatalog)
  }

  function renderCatalog(cat: PackCatalogResult): void {
    if (signal.aborted) return
    lastCatalog = cat
    showcaseNotice.replaceChildren()
    showcaseGrid.replaceChildren()

    const list: CatalogPack[] = activeTab === 'worlds'
      ? [...cat.worlds]
      : [
        ...cat.bundled,
        ...cat.scenes.filter(item => !cat.bundled.some(b => b.id === item.id)),
      ]

    if (!cat.remoteConfigured && !list.length && !cat.remoteError) {
      showcaseWrap.hidden = true
      return
    }
    showcaseWrap.hidden = false
    showcaseHeading.textContent = activeTab === 'worlds'
      ? t('✨ 在线世界资源库', '✨ Online Worlds')
      : t('✨ 在线房子资源库', '✨ Online Houses')
    showcaseSub.textContent = activeTab === 'worlds'
      ? t('看中哪个大世界点一下就能下载体验，不想要随时可以卸载。', 'Download extra 3D worlds with one click; uninstall anytime.')
      : t('看中哪栋房子点一下就能下载装进世界，不想要随时可以卸载。', 'Download extra houses with one click; uninstall anytime.')

    if (cat.remoteError) showcaseNotice.append(ui.msgline(cat.remoteError, true))
    if (!list.length && !cat.remoteError) {
      showcaseNotice.append(ui.msgline(
        activeTab === 'worlds'
          ? t('更多风格世界正在陆续上架中，目前也可以直接拖入本地 .zip 压缩包安装。', 'More themed worlds are coming soon — you can also drop any local .zip pack here anytime.')
          : t('更多独立房子正在陆续上架中，目前也可以直接拖入本地 .zip 压缩包安装。', 'More standalone houses are coming soon — you can also drop any local .zip pack here anytime.'),
      ))
      return
    }

    for (const pack of list) {
      const kind: 'world' | 'scene' = activeTab === 'worlds' ? 'world' : 'scene'
      const card = ui.h('article', 'house-scene-card house-catalog-card')
      card.dataset.catalogId = pack.id
      card.append(tile(pack.name, pack.id, pack.thumbUrl))
      const body = ui.h('div', 'house-scene-content')
      const metaBits: string[] = []
      if (kind === 'world') {
        if (pack.liveable && pack.spotCount) metaBits.push(t(`${pack.spotCount} 个生活位置`, `${pack.spotCount} spots`))
        if (pack.plotCount) metaBits.push(t(`${pack.plotCount} 块可摆空地`, `${pack.plotCount} open plots`))
      } else if (pack.spotCount) {
        metaBits.push(t(`${pack.spotCount} 个互动位置`, `${pack.spotCount} spots`))
      }
      const sz = formatSize(pack.sizeBytes)
      if (sz) metaBits.push(sz)
      body.append(ui.h('h4', null, pack.name))
      if (pack.summary) body.append(ui.h('p', 'house-catalog-summary', pack.summary))
      if (metaBits.length) body.append(ui.h('div', 'house-scene-stats', metaBits.join(' · ')))

      const badges = ui.h('div', 'house-scene-badges')
      if (kind === 'world') {
        if (pack.liveable && !pack.plotCount) badges.append(ui.pill(t('自带小家 · 开箱即住', 'Ready to live in'), 'on'))
        else if (pack.plotCount) badges.append(ui.pill(t('带空地 · 可摆房子', 'Open plots')))
      }
      if (pack.hasScripts) badges.append(ui.pill(t('含专属光影动效', 'Custom visuals')))
      if (pack.installed) badges.append(ui.pill(t('已安装', 'Installed'), 'on'))
      body.append(badges)

      const actions = ui.h('div', 'house-scene-actions')
      actions.append(ui.button(
        pack.installed ? t('重新安装', 'Reinstall') : t('下载并安装', 'Download & Install'),
        {
          size: 'sm',
          variant: pack.installed ? undefined : 'primary',
          onClick: () => {
            void action(t(`正在下载「${pack.name}」`, `Downloading ${pack.name}`), async () => {
              const staged = await ctx.invoke<StagedAutoResult>('stageCatalogPack', [{
                id: pack.id, kind, source: pack.source,
              }])
              openStagedReview(staged)
            })
          },
        },
      ))
      body.append(actions)
      card.append(body)
      showcaseGrid.append(card)
    }
  }

  async function loadCatalog(showToast = false): Promise<void> {
    if (signal.aborted) return
    refreshCatalogBtn.disabled = true
    try {
      const cat = await ctx.invoke<PackCatalogResult>('catalog')
      renderCatalog(cat)
      if (showToast && !cat.remoteError && cat.remoteConfigured) ui.toast(t('资源库已刷新', 'Showcase refreshed'), 'ok')
    } catch (err) {
      if (!signal.aborted) {
        showcaseNotice.replaceChildren(ui.msgline(err instanceof Error ? err.message : String(err), true))
      }
    } finally {
      refreshCatalogBtn.disabled = false
    }
  }

  function discard(kind: 'world' | 'scene', token: string): void {
    if (!signal.aborted) void ctx.invoke('discardImport', [{ kind, token }]).catch(() => {})
  }

  function chooseFiles(): void {
    if (signal.aborted || working) return
    const body = ui.h('div', 'house-import-chooser')
    const zip = ui.h('input')
    zip.type = 'file'
    zip.accept = '.zip,application/zip'
    const folder = ui.h('input')
    folder.type = 'file'
    folder.setAttribute('webkitdirectory', '')
    folder.multiple = true
    const drop = ui.h('div', 'house-import-drop', t('直接把 .zip 压缩包或文件夹拖到这里，系统会自动识别是世界还是房子', 'Drop any world or house .zip / folder here — auto-detected'))
    body.append(
      ui.h('p', null, t('支持单个或多个世界，或单个或多个独立房子打成的 .zip 压缩包及解压后的文件夹（世界与房子请分开打包，总大小不超过 40 MB）。',
        'Supports .zip archives or unpacked folders for worlds or houses (package worlds and houses separately, up to 40 MB).')),
      ui.field(t('选择 .zip 压缩包', 'Choose a .zip file'), zip),
      ui.field(t('选择文件夹', 'Choose a folder'), folder),
      drop,
    )
    const drawer = ui.drawer(t('导入本地世界或房子', 'Import Local World or House'), body)
    const drawerDropOpts = { guard: () => body.isConnected, onSuccess: () => drawer.dispose() }
    for (const [input, kind] of [[zip, 'zip'], [folder, 'files']] as const) {
      input.addEventListener('change', () => {
        const files = wrapFiles(Array.from(input.files ?? []))
        input.value = ''
        stageUploaded(async () => files, kind, drawerDropOpts)
      }, { signal })
    }
    bindDropTarget(drop, drawerDropOpts)
  }

  function openWorldTrustDrawer(world: WorldCard): void {
    const scriptList = world.scriptFiles ?? []
    if (!scriptList.length || working || signal.aborted) return
    const body = ui.h('div', 'house-import-review')
    const card = ui.h('section', 'house-review-pack')
    const details = ui.h('div', 'house-review-details')
    const warning = ui.h('div', 'house-review-script')
    const scripts = ui.h('ul')
    for (const path of scriptList) scripts.append(ui.h('li', null, path))
    const confirmBtn = ui.button(t('确认并启用', 'Confirm & Enable'), {
      variant: 'primary', onClick: () => {
        void action(t('正在启用专属光影动效', 'Enabling custom visuals'), async () => {
          const next = await ctx.invoke<LibraryState>('trustWorldScripts', [{ id: world.id, scriptFiles: scriptList }])
          if (signal.aborted) return
          drawer.dispose()
          render(next)
          ui.toast(t(`已启用「${world.name}」的专属光影动效`, `Enabled custom visuals for ${world.name}`), 'ok')
          await ctx.refresh()
        })
      },
    })
    confirmBtn.disabled = true
    const agree = ui.checkbox(
      t('我确认来源可靠，允许启用专属动态光影与效果', 'I trust this source and allow its custom 3D visuals'),
      { onChange: checked => { confirmBtn.disabled = !checked } },
    )
    warning.append(
      ui.h('strong', null, t('这个世界带有专属动态光影与交互效果', 'This world includes custom 3D visuals')),
      ui.h('p', 'house-review-script-note', t(
        '这些效果只在 3D 画面里运行，不会改动你的软件本体；系统会自动核对文件完整性，防止被篡改。',
        'These visuals run only inside the 3D view and are verified against tampering.',
      )),
      scripts,
      agree.el,
    )
    details.append(ui.h('strong', null, world.name), warning)
    card.append(details)
    const actions = ui.rowbar()
    actions.append(ui.button(t('取消', 'Cancel'), { onClick: () => drawer.dispose() }), confirmBtn)
    body.append(card, actions)
    const drawer = ui.drawer(t('启用专属光影动效', 'Enable Custom Visuals'), body)
  }

  function openStagedReview(staged: StagedAutoResult): void {
    ctx.notifyOnUnmount?.('discardImport', [{ kind: staged.kind, token: staged.review.token }])
    if (signal.aborted) {
      discard(staged.kind, staged.review.token)
      return
    }
    const isWorld = staged.kind === 'world'
    const preview = staged.review
    const hasPacks = preview.packs.length > 0
    const body = ui.h('div', 'house-import-review')
    body.append(ui.h('p', 'house-scenes-guide', !hasPacks
      ? (isWorld
        ? t('未能从压缩包中识别到可安装的世界，请检查下方校验失败原因。', 'No installable worlds found in this package. Check the errors below.')
        : t('未能从压缩包中识别到可安装的房子，请检查下方校验失败原因。', 'No installable houses found in this package. Check the errors below.'))
      : isWorld
        ? t('已自动识别为「世界」压缩包，确认下方信息即可安装。', 'Detected as a World package. Confirm below to install.')
        : t('已自动识别为「房子」压缩包，确认下方信息即可安装。', 'Detected as a House package. Confirm below to install.')))
    for (const problem of preview.problems) body.append(ui.msgline(`${problem.dir} · ${problem.reason}`, true))

    const eligibleScripts = preview.packs.filter(pack => pack.hasScripts && !pack.protectedCollision)
    const trustAll = eligibleScripts.length > 1 ? ui.checkbox(preview.sha256Verified
      ? t('我确认来源可靠，允许启用所选内容的专属动态光影与效果（已核对文件完整性）',
        'I trust these sources and allow their custom 3D visuals (integrity verified).')
      : t('我确认来源可靠，允许启用所选内容的专属动态光影与效果',
        'I trust these sources and allow their custom 3D visuals.'), {
        onChange: checked => {
          for (const row of selectedScriptRows()) row.trust?.setChecked(checked)
          update()
        },
      }) : undefined
    if (trustAll) {
      trustAll.el.classList.add('house-review-trust-all')
      body.append(trustAll.el)
    }

    const rows = preview.packs.map(pack => {
      const card = ui.h('section', 'house-review-pack')
      const details = ui.h('div', 'house-review-details')
      card.append(tile(pack.name, pack.id, pack.thumb), details)
      const select = ui.checkbox(pack.name, { checked: !pack.protectedCollision, disabled: pack.protectedCollision, onChange: update })
      const statLine = isWorld
        ? (() => {
            const worldPack = pack as WorldImportReview['packs'][number]
            const bits: string[] = []
            if (worldPack.spotCount && worldPack.spotCount > 0) {
              bits.push(t(`${worldPack.spotCount} 个生活位置`, `${worldPack.spotCount} spots`))
            }
            bits.push(t(`${worldPack.districtCount} 个片区`, `${worldPack.districtCount} areas`))
            if (worldPack.plotCount > 0 || !worldPack.spotCount) {
              bits.push(t(`${worldPack.plotCount} 块可摆空地`, `${worldPack.plotCount} open plots`))
            }
            return bits.join(' · ')
          })()
        : t(`${(pack as SceneImportReview['packs'][number]).spotCount} 个互动位置 · ${(pack as SceneImportReview['packs'][number]).roomCount} 个房间`,
          `${(pack as SceneImportReview['packs'][number]).spotCount} spots · ${(pack as SceneImportReview['packs'][number]).roomCount} rooms`)
      details.append(select.el, ui.h('div', 'house-scene-stats', statLine))

      let replace
      let trust
      if (pack.protectedCollision) {
        details.append(ui.msgline(t('这是插件内置保留的默认内容，不能覆盖。', 'This built-in item is protected and cannot be overwritten.'), true))
      } else if (pack.installed) {
        replace = ui.checkbox(t(`覆盖已安装的「${pack.installed}」`, `Replace installed "${pack.installed}"`), { onChange: update })
        details.append(replace.el)
      }
      if (pack.hasScripts) {
        trust = ui.checkbox(t('我确认来源可靠，允许启用专属动态光影与效果',
          'I trust this source and allow its custom 3D visuals'), { disabled: pack.protectedCollision, onChange: update })
        const warning = ui.h('div', 'house-review-script')
        warning.append(
          ui.h('strong', null, isWorld
            ? t('这个世界带有专属动态光影与交互效果', 'This world includes custom 3D visuals')
            : t('这栋房子带有专属动态光影与交互效果', 'This house includes custom 3D visuals')),
          ui.h('p', 'house-review-script-note', t(
            '这些效果只在 3D 画面里运行，不会改动你的软件本体；下方为效果文件清单，系统会自动核对完整性。',
            'Runs only inside the 3D view without touching the app. Files below are integrity-checked.',
          )),
        )
        const scripts = ui.h('ul')
        for (const path of pack.scriptFiles) scripts.append(ui.h('li', null, path))
        warning.append(scripts, trust.el)
        details.append(warning)
      }
      body.append(card)
      return { id: pack.id, select, replace, trust }
    })

    const selectedRows = () => rows.filter(row => row.select.checked && !row.select.input.disabled)
    const selectedScriptRows = () => selectedRows().filter(row => row.trust)

    let pending = true
    let committing = false
    function cleanup(): void {
      if (!pending || committing) return
      pending = false
      discard(staged.kind, preview.token)
    }

    const actions = ui.rowbar()
    const submit = ui.button(t('确认安装', 'Install'), {
      variant: 'primary', onClick: () => {
        void action(isWorld ? t('正在安装世界', 'Installing world') : t('正在安装房子', 'Installing house'), async () => {
          committing = true
          try {
            const selected = selectedRows()
            const result = await ctx.invoke<{ kind: 'world' | 'scene'; installed: string[]; state: LibraryState }>('commitImport', [{
              kind: staged.kind,
              token: preview.token,
              selectedIds: selected.map(row => row.id),
              replaceIds: selected.filter(row => row.replace?.checked).map(row => row.id),
              trustScriptIds: selected.filter(row => row.trust?.checked).map(row => row.id),
            }])
            pending = false
            drawer.dispose()
            activeTab = isWorld ? 'worlds' : 'scenes'
            render(result.state)
            syncCatalogInstalledState(result.state)
            ui.toast(isWorld
              ? t(`已安装 ${result.installed.length} 个世界！点卡片上的「让伙伴来这里」就能切换过去。`, `Installed ${result.installed.length} world(s).`)
              : t(`已安装 ${result.installed.length} 栋房子！`, `Installed ${result.installed.length} house(s).`), 'ok')
            await ctx.refresh()
          } finally {
            committing = false
            if (!body.isConnected) cleanup()
          }
        })
      },
    })
    actions.append(ui.button(t('取消', 'Cancel'), { onClick: () => { cleanup(); drawer.dispose() } }), submit)
    body.append(actions)

    const drawer = ui.drawer(isWorld ? t('确认安装世界', 'Confirm World Installation') : t('确认安装房子', 'Confirm House Installation'), body)
    const observer = new MutationObserver(() => {
      if (body.isConnected) return
      observer.disconnect()
      cleanup()
    })
    const host = body.closest('[role="dialog"]')?.parentElement
    if (host) observer.observe(host, { childList: true, subtree: true })
    ctx.own({ dispose: () => observer.disconnect() })
    update()

    function update(): void {
      if (trustAll) {
        const scriptRows = selectedScriptRows()
        const trusted = scriptRows.filter(row => row.trust?.checked).length
        trustAll.input.disabled = !scriptRows.length
        trustAll.setChecked(trusted > 0 && trusted === scriptRows.length)
        trustAll.input.indeterminate = trusted > 0 && trusted < scriptRows.length
      }
      const selected = selectedRows()
      submit.disabled = !selected.length || selected.some(row =>
        (row.replace && !row.replace.checked) || (row.trust && !row.trust.checked))
    }
  }

  try {
    const initialState = await ctx.invoke<unknown>('state')
    if (!isLibraryState(initialState)) {
      warnings.append(ui.msgline(t(
        '旧版面板入口已合并至「世界与房子」，请刷新控制台后从「世界与房子」打开。',
        'This legacy panel has moved to "Worlds & Houses". Please refresh the console and open "Worlds & Houses".',
      )))
      return
    }
    render(initialState)
    void loadCatalog(false)
  } catch (err) {
    if (!signal.aborted) warnings.append(ui.msgline(err instanceof Error ? err.message : String(err), true))
  }
}

async function mountLegacyPanel(ctx: WebUiPanelContext): Promise<void> {
  const { ui, signal } = ctx
  const chinese = ctx.language === 'zh' || ctx.language === 'zh-Hant'
  const t = (zh: string, en: string) => chinese ? zh : en
  const sheet = ui.sheet({ title: t('世界与房子', 'Worlds & Houses') })
  const notice = ui.msgline(t(
    '「场景与导入」「世界地图与导入」已合并为「世界与房子」面板，请刷新控制台并从「世界与房子」管理。',
    'Legacy scenes and worlds panels have merged into "Worlds & Houses". Refresh the console to use the unified panel.',
  ))
  sheet.body.append(notice)
  ctx.root.append(sheet.el)
  try {
    const raw = await ctx.invoke<{ gatewayUrl?: unknown }>('state')
    if (signal.aborted) return
    if (typeof raw?.gatewayUrl === 'string' && raw.gatewayUrl) {
      const link = ui.h('a', 'btn sm primary', t('打开 3D 世界', 'Open 3D World'))
      link.href = raw.gatewayUrl
      link.target = '_blank'
      link.rel = 'noopener'
      const bar = ui.rowbar()
      bar.append(link)
      sheet.body.append(bar)
    }
  } catch { /* Legacy state lookup is optional for the redirect notice. */ }
}

export default {
  panels: {
    view: { mount: mountView },
    library: { mount: mountLibrary },
    scenes: { mount: mountLegacyPanel },
    worlds: { mount: mountLegacyPanel },
  },
} satisfies WebUiClientBundle
