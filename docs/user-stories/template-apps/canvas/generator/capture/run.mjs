// bun generator/capture/run.mjs --slug <slug> --base <url> [--key <key>]
//
// Re-reads the live components the boards draw as the engine renders them. Each entry of
// captures.json names a page, a viewport and the element to read; the in-page reader (freeze.js)
// returns JSON, which is written into frozen.json under the entry's key.
//
// Run it against a preview of the template (`bun run app:template <slug>`). An entry with
// `scheme: 'dark'` is read with the browser preferring dark, for a dark frame whose component
// follows the reader's colour scheme (a code block); every other entry reads light.
// Then `bun generator/gen.mjs --check` and `bun generator/measure.mjs`.

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'

const HERE = new URL('.', import.meta.url).pathname
const STORE = join(HERE, '../frozen.json')
const arg = (k) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : undefined)
const slug = arg('--slug'), base = arg('--base'), onlyKey = arg('--key')
if (!slug || !base) {
  console.error('usage: bun generator/capture/run.mjs --slug <slug> --base <url> [--key <key>]')
  process.exit(2)
}

const { captures } = JSON.parse(readFileSync(join(HERE, 'captures.json'), 'utf8'))
const reader = readFileSync(join(HERE, 'freeze.js'), 'utf8')
const todo = captures.filter((c) => c.slug === slug && (!onlyKey || c.key === onlyKey))
const store = JSON.parse(readFileSync(STORE, 'utf8'))
const browser = await chromium.launch()
try {
  for (const c of todo) {
    const ctx = await browser.newContext({ viewport: { width: c.viewport[0], height: c.viewport[1] }, deviceScaleFactor: 1, colorScheme: c.scheme ?? 'light' })
    const page = await ctx.newPage()
    await page.goto(base + c.route, { waitUntil: 'load' })
    await page.waitForTimeout(1200)
    const raw = await page.evaluate(`${reader}(${JSON.stringify(c.selector)}, ${c.index})`)
    await ctx.close()
    if (!raw || raw === 'null') throw new Error(`${c.key}: nothing matched ${c.selector} on ${c.route}`)
    const j = JSON.parse(raw)
    // the board prints the template's default port, never the one the run serves on
    j.html = j.html.replace(/localhost:\d{4,5}/g, 'localhost:3000')
    store[c.key] = j
    console.log(c.key)
  }
} finally {
  await browser.close()
}
writeFileSync(STORE, JSON.stringify(store, null, 1) + '\n')
