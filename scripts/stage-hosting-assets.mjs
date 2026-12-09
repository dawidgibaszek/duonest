import { copyFile, mkdir, readdir, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const output = new URL('../dist-hosting/', import.meta.url)
const html = (await readdir(output, { recursive: true }))
  .map(path => path.replaceAll('\\', '/'))
  .filter(path => path.endsWith('.html') && path !== '200.html')
  .sort()
const expectedPages = [
  '404.html',
  'admin/index.html',
  'index.html',
  'polityka-prywatnosci/index.html',
  'pomoc/index.html',
  'regulamin/index.html',
  'usun-konto/index.html'
]
if (html.join(',') !== expectedPages.join(',')) {
  throw new Error(`Unexpected pages in the Hosting build: ${html.join(', ')}`)
}
await rm(new URL('200.html', output), { force: true })

const assets = [
  'logo.svg',
  'favicon.ico',
  'apple-touch-icon.png',
  'icon.png',
  'connectivity.txt',
  'sw.js',
  'fonts/nunito-latin.woff2',
  'fonts/nunito-latin-ext.woff2',
  'fonts/nunito-OFL.txt'
]

for (const asset of assets) {
  const source = new URL(`../public/${asset}`, import.meta.url)
  const target = new URL(asset, output)
  await mkdir(dirname(fileURLToPath(target)), { recursive: true })
  await copyFile(source, target)
}
