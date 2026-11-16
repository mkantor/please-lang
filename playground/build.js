// @ts-check

/**
 * Bundles the playground into a self-contained `dist/index.html`.
 */

import * as esbuild from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const sourceDirectory = path.join(import.meta.dirname, 'src')
const outputDirectory = path.join(import.meta.dirname, 'dist')

/**
 * Bundles an entry point, returning the contents of each output file by
 * extension. Monaco imports CSS, which esbuild puts in a separate file.
 *
 * @param {string} entryPoint
 * @param {Record<string, string>} define
 * @returns {Promise<Readonly<Record<string, string>>>}
 */
const bundle = async (entryPoint, define = {}) => {
  const { outputFiles } = await esbuild.build({
    entryPoints: [entryPoint],
    bundle: true,
    minify: true,
    format: 'iife',
    target: 'es2022',
    alias: { 'node:util': path.join(sourceDirectory, 'node-util.ts') },
    define,
    loader: { '.ttf': 'dataurl', '.wasm': 'binary' },
    outdir: outputDirectory,
    write: false,
  })
  return Object.fromEntries(
    outputFiles.map(file => [path.extname(file.path), file.text]),
  )
}

const { '.js': languageWorkerSource } = await bundle(
  path.join(sourceDirectory, 'language-worker.ts'),
)
const { '.js': script = '', '.css': style = '' } = await bundle(
  path.join(sourceDirectory, 'main.ts'),
  { languageWorkerSource: JSON.stringify(languageWorkerSource) },
)
const template = await readFile(
  path.join(sourceDirectory, 'index.html'),
  'utf8',
)
const page = template
  // These HTML comments are template variables in index.html.
  .replace('<!-- bundled style -->', () => `<style>${style}</style>`)
  .replace(
    '<!-- bundled script -->',
    () => `<script>${script.replaceAll('<!--', '<\\x21--')}</script>`,
  )

await mkdir(outputDirectory, { recursive: true })
await writeFile(path.join(outputDirectory, 'index.html'), page)
