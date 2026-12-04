import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Language } from 'cortico/core/language.ts'
import { resolvePackAsset } from './scene-registry.ts'
import { zipFiles, type ImportFile } from './zip.ts'

const ROOT = 'rains-world-creator-kit'
export const CREATOR_KIT_FILENAME = ROOT + '.zip'
const kitDocs = ['AGENT-GUIDE.md', 'FIRST-PERSON-GUIDE.md']
const sdkDocs = ['SCENE-PACK-SDK.md', 'WORLD-PACK-SDK.md']

export function resolveCreatorKitDir() {
  return fileURLToPath(new URL('../creator-kit/', import.meta.url))
}

export function resolveDocsDir() {
  return fileURLToPath(new URL('../docs/', import.meta.url))
}

export function creatorDocAsset(pathname: string) {
  if (!pathname.startsWith('/docs/')) return null
  const name = pathname.slice('/docs/'.length)
  const root = kitDocs.includes(name) ? resolveCreatorKitDir() : sdkDocs.includes(name) ? resolveDocsDir() : null
  return root ? resolvePackAsset(root, name) : null
}

export function collectCreatorKitFiles(): ImportFile[] {
  const root = resolveCreatorKitDir()
  const files: ImportFile[] = []
  function visit(dir: string, prefix: string) {
    for (const name of readdirSync(dir).sort()) {
      if (name.startsWith('.')) continue
      const file = join(dir, name)
      const stat = lstatSync(file)
      if (stat.isSymbolicLink()) continue
      const path = prefix + name
      if (stat.isDirectory()) visit(file, path + '/')
      else if (stat.isFile()) files.push({ path, bytes: readFileSync(file) })
    }
  }
  if (!lstatSync(join(root, '.')).isDirectory()) throw new Error('Creator kit directory is unavailable')
  visit(root, '')
  for (const name of sdkDocs) {
    const path = resolvePackAsset(resolveDocsDir(), name)
    if (!path) throw new Error('Missing creator SDK: ' + name)
    const source = readFileSync(path, 'utf8').replaceAll('](../creator-kit/', '](../')
    files.push({ path: 'docs/' + name, bytes: Buffer.from(source) })
  }
  return files
}

export function buildCreatorKitZip() {
  const files = collectCreatorKitFiles()
  const bytes: Uint8Array = zipFiles(files.map(file => ({ ...file, path: ROOT + '/' + file.path })))
  return { bytes, filename: CREATOR_KIT_FILENAME, files: files.length }
}

export function creatorKitPrompts(language: Language = 'zh', idea?: string) {
  const en = language !== 'zh' && language !== 'zh-Hant'
  const intro = en
    ? 'Work inside the unzipped rains-world-creator-kit folder. Read the 1-page AGENT-GUIDE.md (treat docs/ and FIRST-PERSON-GUIDE.md as on-demand references—no need to read them upfront).'
    : '在解压后的 rains-world-creator-kit 目录里工作，先读一页纸的 AGENT-GUIDE.md（docs/ 和 FIRST-PERSON-GUIDE.md 当字典按需查即可，不用全读）。'
  const talk = en
    ? 'Do not start building yet: briefly align on vibe and plan with me first; modeling tools, plain GLBs, or custom adapter.js are all up to you.'
    : '先别急着动手，先跟我对齐想要的风格和想法再开干；建模工具、纯 GLB 或自定义 adapter.js 全部自由发挥。'
  const finish = en
    ? 'Stay strictly inside this folder—do not take over my desktop or Coopanion. When done, run `node tools/pack-check.mjs <pack-dir> --pack <out.zip>`, fix any ERROR, and hand me the ZIP path(s).'
    : '只在当前目录操作，不要擅自操控我的桌面或 Coopanion。做完运行 `node tools/pack-check.mjs <pack-dir> --pack <out.zip>` 修完 ERROR，把 ZIP 路径交给我就好。'
  const brief = idea?.trim() ? '\n\n' + (en ? 'Idea: ' : '想法：') + idea.trim() : ''
  const build = (task: string) => [intro, task, talk, finish].join('\n\n') + brief
  return {
    scene: build(en
      ? 'We are creating a Scene Pack (building, room, or any standalone space).'
      : '我们要一起做一个场景包（建筑、房间或任意独立空间）。'),
    world: build(en
      ? 'We are creating a World Pack (neighborhood, island, courtyard, or any custom world).'
      : '我们要一起做一个世界包（街区、小岛、庭院或任意大世界）。'),
    bundle: build(en
      ? 'We are creating a paired World Pack plus matching Scene Pack(s) linked via worldMap.plot (note world-first install order).'
      : '我们要一起做一个配套小世界和若干场景包（用 worldMap.plot 关联地块，交付时注明先装世界再装场景）。'),
  }
}
