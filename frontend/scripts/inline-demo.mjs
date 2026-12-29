// يدمج الـ JS والـ CSS داخل HTML واحد للمعاينة بدون سيرفر.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'

const dir = new URL('../dist-demo/', import.meta.url)
const read = (path) => readFileSync(new URL(path.replace(/^\//, ''), dir), 'utf8')
let html = read('index.html')
let script = ''
const images = {}
html = html
  .replace(/<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/, (_, src) => {
    script = read(src).replaceAll('</script', '<\\/script')
    return ''
  })
  .replace(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/, (_, href) => `<style>${read(href)}</style>`)
  .replace(/<link rel="icon"[^>]*>/, '')
  .replace('</body>', () => `<script type="module">${script}</script></body>`)
for (const file of readdirSync(new URL('renders/', dir))) {
  const data = readFileSync(new URL(`renders/${file}`, dir)).toString('base64')
  images[`/renders/${file}`] = `data:image/webp;base64,${data}`
}
html = html.replace('<script type="module">', () => `<script>window.__IMG=${JSON.stringify(images)}</script><script type="module">`)
writeFileSync(new URL('preview.html', dir), html)
