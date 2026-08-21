import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { transform } from 'lightningcss'
import { defineConfig, type TsdownPlugin } from 'tsdown'

const CLIENT_EXTERNALS = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/cordis',
  '@deepseek-ai/dsh-client-connection/client',
  '@deepseek-ai/dsh-client-locale/client',
  '@deepseek-ai/dsh-client-runtime/client',
  '@deepseek-ai/dsh-client-ui-conversation/client',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-slots/client',
  '@deepseek-ai/dsh-client-ui-settings/client',
]

const CSS_PREFIX = '\0dsh-auto-approve-css:'

function inlineCss(): TsdownPlugin {
  return {
    name: 'dsh-auto-approve:inline-css',
    async resolveId(source, importer) {
      if (!source.endsWith('.css')) return null
      const resolved = await this.resolve(source, importer, { skipSelf: true })
      return resolved === null ? null : `${CSS_PREFIX}${Buffer.from(resolved.id).toString('base64url')}`
    },
    async load(id) {
      if (!id.startsWith(CSS_PREFIX)) return null
      const filename = Buffer.from(id.slice(CSS_PREFIX.length), 'base64url').toString()
      const source = await readFile(filename)
      const result = transform({ filename, code: source, minify: true })
      const css = JSON.stringify(new TextDecoder().decode(result.code))
      const styleId = JSON.stringify(`dsh-auto-approve/${basename(filename)}`)
      return {
        code: `const css=${css};const styleId=${styleId};if(typeof document!=="undefined"){const exists=Array.from(document.querySelectorAll("style[data-dsh-auto-approve-css]")).some(style=>style.dataset.dshAutoApproveCss===styleId);if(!exists){const style=document.createElement("style");style.dataset.dshAutoApproveCss=styleId;style.textContent=css;document.head.appendChild(style)}}export default css;`,
        moduleType: 'js',
      }
    },
  }
}

export default defineConfig([
  {
    entry: { index: 'src/index.ts' },
    outDir: 'lib',
    format: 'esm',
    platform: 'node',
    target: 'node22',
    sourcemap: true,
    dts: false,
    clean: false,
    outExtensions: () => ({ js: '.js' }),
    deps: {
      alwaysBundle: [
        '@deepseek-ai/schemastery',
      ],
      neverBundle: [],
      onlyBundle: false,
    },
  },
  {
    entry: { client: 'src/client/index.tsx' },
    outDir: 'lib',
    format: 'cjs',
    platform: 'browser',
    target: 'es2022',
    sourcemap: true,
    dts: false,
    clean: false,
    outExtensions: () => ({ js: '.js' }),
    deps: { neverBundle: CLIENT_EXTERNALS, alwaysBundle: [], onlyBundle: false },
    plugins: [inlineCss()],
    banner: 'window.__ModuleLoader__.load({id:"dsh-auto-approve",factory:(require)=>{var module={exports:{}};var exports=module.exports;',
    footer: 'return module.exports;}});',
  },
])
