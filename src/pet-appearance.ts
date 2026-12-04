import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PACK_ID_RE } from './figures.ts'

const disconnected = { connected: false } as const
export interface PetDescriptor {
  id: string
  frameUrl: string
  entry: string
  exportName: string
  baseUrl: string
  model: unknown
  scheme: string | undefined
  skin: Record<string, unknown>
  words: string[]
  can: unknown
}

export type PetAppearance =
  | typeof disconnected
  | { connected: true; descriptor: PetDescriptor; descriptors?: Record<string, PetDescriptor> }

async function buildDescriptor(
  origin: string,
  pack: Record<string, unknown>,
  activeSkin: Record<string, unknown>,
  json: (path: string) => Promise<unknown>,
): Promise<PetDescriptor | null> {
  const id = typeof pack?.id === 'string' ? pack.id : ''
  if (!id || !PACK_ID_RE.test(id)) return null
  const expectedBase = pack.base === '/web/' + id + '/' || pack.base === '/packs/' + id + '/'
  if (!expectedBase || typeof pack.entry !== 'string' || typeof pack.export !== 'string') return null
  const baseUrl = origin + pack.base
  const entry = new URL(pack.entry, baseUrl).href
  if (!entry.startsWith(baseUrl)) return null
  let model: unknown = null
  if (typeof pack.model === 'string' && pack.model) {
    const modelUrl = new URL(pack.model, baseUrl).href
    if (!modelUrl.startsWith(baseUrl)) return null
    model = await json(modelUrl.slice(origin.length))
  }
  const isActive = activeSkin.figure === id
  const skin = isActive ? activeSkin : { figure: id }
  const scheme = isActive
    ? (typeof activeSkin.scheme === 'string' ? activeSkin.scheme : undefined)
    : (typeof pack.defaultScheme === 'string' ? pack.defaultScheme : undefined)
  return {
    id,
    frameUrl: origin + '/figure-frame?pack=' + encodeURIComponent(id),
    entry,
    exportName: pack.export,
    baseUrl,
    model,
    scheme,
    skin,
    words: Array.isArray(pack.vocab)
      ? pack.vocab.flatMap((word: { id?: unknown }) => typeof word?.id === 'string' ? [word.id] : [])
      : [],
    can: pack.can ?? {},
  }
}

async function probe(port: number): Promise<PetAppearance> {
  const origin = 'http://127.0.0.1:' + port
  async function json(path: string, signal: AbortSignal) {
    const response = await fetch(origin + path, { signal, redirect: 'error' })
    if (!response.ok) throw new Error('Desktop Pet HTTP status ' + response.status)
    return response.json()
  }
  const probeSignal = AbortSignal.timeout(800)
  const [state, packs] = await Promise.all([json('/api/state', probeSignal), json('/api/figures', probeSignal)]) as [
    { skin?: Record<string, unknown> },
    unknown,
  ]
  const skin = state?.skin
  if (!skin || typeof skin.figure !== 'string' || !PACK_ID_RE.test(skin.figure) || !Array.isArray(packs)) {
    throw new Error('Unrecognized Desktop Pet server')
  }
  const id = skin.figure
  const modelSignal = AbortSignal.timeout(2500)
  const fetchModel = (path: string) => json(path, modelSignal)
  const entries = await Promise.all(
    packs.map(async (pack) => {
      if (!pack || typeof pack !== 'object' || Array.isArray(pack)) return null
      try {
        return await buildDescriptor(origin, pack as Record<string, unknown>, skin, fetchModel)
      } catch {
        return null
      }
    }),
  )
  const descriptors: Record<string, PetDescriptor> = {}
  for (const desc of entries) {
    if (desc) descriptors[desc.id] = desc
  }
  const descriptor = descriptors[id]
  if (!descriptor) throw new Error('Desktop Pet figure unavailable')
  return { connected: true, descriptor, descriptors }
}

export class PetAppearanceProbe {
  private current?: { botDir: string; expires: number; settled: boolean; pending: Promise<PetAppearance> }

  get(botDir: string, opts?: { refresh?: boolean }): Promise<PetAppearance> {
    const now = Date.now()
    const cur = this.current
    if (cur && cur.botDir === botDir && (!cur.settled || (cur.expires > now && !opts?.refresh))) {
      return cur.pending
    }
    const pending = this.find(botDir)
    const entry = { botDir, expires: now + 5000, settled: false, pending }
    this.current = entry
    void pending.then(
      result => {
        if (this.current !== entry) return
        if (result.connected) {
          entry.settled = true
          entry.expires = Date.now() + 5000
        } else {
          // Do not cache disconnected probes past completion so retries / late-started Desktop Pet connect immediately.
          this.current = undefined
        }
      },
      () => {
        if (this.current === entry) this.current = undefined
      },
    )
    return pending
  }

  private async find(botDir: string): Promise<PetAppearance> {
    let configured: number | undefined
    try {
      const config = JSON.parse(readFileSync(join(botDir, 'config.json'), 'utf8')).worlds?.['desktop-pet']
      const port = config?.port ?? config?.window?.port
      if (Number.isInteger(port) && port > 0 && port <= 65535) configured = port
    } catch { /* Probe the standard loopback ports. */ }
    if (configured) {
      try { return await probe(configured) } catch { /* The configured port may be busy. */ }
    }
    const ports = Array.from({ length: 10 }, (_, index) => 7797 + index).filter(port => port !== configured)
    return Promise.any(ports.map(probe)).catch(() => disconnected)
  }
}
