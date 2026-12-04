import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(import.meta.url)
const framework = process.env.CORTICO_ROOT
  ? resolve(process.env.CORTICO_ROOT, 'package.json')
  : fileURLToPath(new URL('../../../Cortico/package.json', import.meta.url))
const resolvers = [require, createRequire(framework)]
try {
  resolvers.push(createRequire(require.resolve('cortico-world-desktop-pet/web/kit/body.js')))
} catch { /* The world bundle can be built without desktop-pet. */ }

let esbuild
for (const resolveFrom of resolvers) {
  try { esbuild = resolveFrom('esbuild') } catch (err) {
    if (err?.code !== 'MODULE_NOT_FOUND') throw err
  }
  if (esbuild) break
}
esbuild ??= require(join(dirname(framework), 'node_modules/.pnpm/esbuild@0.28.2/node_modules/esbuild/lib/main.js'))

await esbuild.build({
  absWorkingDir: root,
  entryPoints: { webui: 'src/webui/client.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'browser',
  format: 'esm',
  target: 'es2022',
  define: { __RAINS_NATIVE_PANEL__: 'true' },
  loader: { '.html': 'text' },
  plugins: [{
    name: 'house-browser-runtime',
    setup(build) {
      build.onLoad({ filter: /draco_decoder\.js$/ }, async ({ path }) => {
        const source = await readFile(path, 'utf8')
        const moduleBody = source.slice(0, source.indexOf("if (typeof exports === 'object'"))
        return { contents: moduleBody + '\nexport default DracoDecoderModule;', loader: 'js' }
      })
      build.onResolve({ filter: /^(fs|path)$/ }, ({ path, importer }) => {
        if (importer.endsWith('draco_decoder.js')) return { path, external: true }
      })
      build.onResolve({ filter: /^(three(?:\/addons\/.+)?|world-sdk)$/ }, ({ path }) => {
        if (path === 'three') return { path: join(root, 'web/vendor/three/three.module.js') }
        if (path === 'world-sdk') return { path: join(root, 'web/js/world-map/world-sdk.js') }
        if (path === 'three/addons/loaders/DRACOLoader.js') return { path: join(root, 'src/webui/panel-draco.js') }
        if (path === 'three/addons/libs/meshopt_decoder.module.js') return { path: join(root, 'src/webui/panel-meshopt.js') }
        return { path: join(root, 'web/vendor', path) }
      })
    },
  }],
  minify: true,
  sourcemap: false,
  logLevel: 'info',
})
