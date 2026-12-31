// bun generator/measure.mjs [--write] [--only <slug>]
//
// The generator's own layout QA — NOT a comparison with the live page. Serves project/
// on a free local port, opens every board in headless Chromium at its declared width, injects the
// harness script from harness.html, and prints overlaps / overflows / empties / leaks / contrast
// per board. `--write` bakes each measured height into heights.json; run gen.mjs again after it.
//
// The runtime (`support.js`) is not available offline, so the one hole a board carries —
// `{{accent}}` — is substituted with its declared default before the page loads. Everything else
// is the published byte stream.

import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

const HERE = new URL('.', import.meta.url).pathname
const PROJECT = join(HERE, '../project')
const WRITE = process.argv.includes('--write')
// `--only <slug>` measures one template's page; `--write` then MERGES its heights into heights.json.
const ONLY = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null
const script = readFileSync(join(HERE, 'harness.html'), 'utf8').match(/<script id="measure">([\s\S]*?)<\/script>/)[1]
const canvas = JSON.parse(readFileSync(join(PROJECT, 'canvas.json'), 'utf8'))

const server = Bun.serve({
  port: 0,
  fetch(req) {
    const path = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '')
    const file = join(PROJECT, path)
    if (!file.startsWith(PROJECT) || !existsSync(file)) return new Response('', { status: 404 })
    let body = readFileSync(file, 'utf8')
    if (path.endsWith('.dc.html')) {
      const def = body.match(/"accent":\{"editor":"color","default":"([^"]+)"/)?.[1]
      if (def) body = body.replaceAll('{{accent}}', def)
    }
    return new Response(body, { headers: { 'content-type': path.endsWith('.html') ? 'text/html; charset=utf-8' : 'application/json' } })
  },
})

const browser = await chromium.launch()
const heights = ONLY && existsSync(join(HERE, 'heights.json')) ? JSON.parse(readFileSync(join(HERE, 'heights.json'), 'utf8')) : {}
const totals = { overlaps: 0, overflows: 0, empties: 0, leaks: 0, lowContrast: 0 }
let engineContrast = 0
try {
  for (const file of canvas.order.filter((f) => !ONLY || f.startsWith(ONLY + '/'))) {
    const b = canvas.boards[file]
    const page = await browser.newPage({ viewport: { width: b.w, height: 900 } })
    await page.goto(`http://localhost:${server.port}/${file}`, { waitUntil: 'networkidle' })
    await page.evaluate(() => document.fonts.ready)
    await page.addScriptTag({ content: script })
    const m = await page.evaluate(() => window.measureBoard())
    await page.close()
    heights[file] = m.height
    for (const k of Object.keys(totals)) totals[k] += m[k]
    engineContrast += m.engineContrast ?? 0
    const flag = m.overlaps + m.overflows + m.empties + m.leaks + m.lowContrast
    console.log(`${flag ? '✗' : '✓'} ${file.padEnd(34)} h ${String(m.height).padStart(5)} (declared ${m.declared}) · overlaps ${m.overlaps} · overflows ${m.overflows} · empties ${m.empties} · leaks ${m.leaks} · contrast ${m.lowContrast}`)
    for (const s of m.samples) console.log('    ' + s)
  }
} finally {
  await browser.close()
  server.stop(true)
}
console.log(`\nTOTAL · overlaps ${totals.overlaps} · overflows ${totals.overflows} · empties ${totals.empties} · leaks ${totals.leaks} · contrast ${totals.lowContrast}`)
// Runs the engine itself paints below AA (marked `data-ec`): reported, never a drawing defect to fix on the board.
console.log(`engine-painted runs below AA (data-ec, an engine finding): ${engineContrast}`)
if (WRITE) {
  writeFileSync(join(HERE, 'heights.json'), JSON.stringify(heights, null, 2) + '\n')
  console.log('heights.json written — rebuild with gen.mjs')
}
if (Object.values(totals).some((n) => n)) process.exitCode = 1
