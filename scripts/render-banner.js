import { spawnSync } from 'node:child_process'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const root = new URL('../', import.meta.url)
const variants = {
  hero: { page: '/threejs-banner/index.html', file: 'threejs-hero.webp' },
  review: { page: '/threejs-banner/code-review.html', file: 'threejs-code-review.webp' },
}
const name = process.argv[2] ?? 'hero'
if (!Object.hasOwn(variants, name)) throw new Error('Choose hero or review')
const variant = variants[name]
const frames = await mkdtemp(join(tmpdir(), 'dhane-banner-'))
const output = fileURLToPath(new URL(`assets/${variant.file}`, root))
const fps = 12
const frameCount = 4 * fps
let browser

try {
  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  })
  const page = await browser.newPage({
    viewport: { width: 1200, height: 360 },
    deviceScaleFactor: 1,
  })
  page.on('pageerror', error => console.error(error))
  const resources = new Map([
    [variant.page, 'text/html'],
    ['/node_modules/three/build/three.module.js', 'text/javascript'],
    ['/node_modules/three/build/three.core.js', 'text/javascript'],
  ])
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    const contentType = resources.get(url.pathname)
    if (url.origin !== 'http://banner.local' || !contentType) return route.abort()
    const path = fileURLToPath(new URL(url.pathname.slice(1), root))
    return route.fulfill({ path, contentType })
  })
  await page.goto(`http://banner.local${variant.page}?render`)
  await page.waitForFunction(() => typeof window.renderFrame === 'function', null, { timeout: 10000 })

  for (let frame = 0; frame < frameCount; frame++) {
    await page.evaluate(phase => window.renderFrame(phase), frame / frameCount)
    const filename = String(frame).padStart(3, '0') + '.png'
    await page.screenshot({ path: join(frames, filename) })
  }

  const encoded = join(frames, 'hero.webp')
  const result = spawnSync('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-framerate', String(fps),
    '-i', join(frames, '%03d.png'), '-c:v', 'libwebp_anim',
    '-quality', '74', '-compression_level', '6', '-loop', '0', encoded,
  ], { stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error('FFmpeg could not encode the banner')
  await copyFile(encoded, output)
  console.log(output)
} finally {
  await browser?.close()
  await rm(frames, { recursive: true, force: true })
}
