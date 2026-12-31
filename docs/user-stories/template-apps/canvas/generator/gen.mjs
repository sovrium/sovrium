// bun generator/gen.mjs [--only <slug>] [--check]
//
// Builds project/: `canvas.json` (the v3 board index: `boards{}`, `order[]`, `notes{}`) and one static
// board per file (one `accent` colour tweak, `$preview` equal to the root's fixed size, 80 / 120
// gutters). One canvas page per scene in scenes/, plus the overview, each board painted from the
// template's own design fragment through the engine (tokens.mjs). The build refuses:
//   1. a `data-kit` naming a type the engine's catalogue does not have,
//   2. a "· proposed" chip not in `scene.requests`, or a request never drawn,
//   3. a leak (`{{` outside the accent hole, `undefined`, `[object Object]`, `NaN`),
//   4. a board over 150 KB, or a total over 12 MB (8 MB soft).
// `--check` exits 1 on any of them; without it the build still prints them and writes nothing
// only when a refusal fired.

import { writeFileSync, mkdirSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { FONTS, BOARD_CSS, APP_CSS, PARTS_CSS, esc, code } from './lib.mjs'
import { loadDesign, frameCss } from './tokens.mjs'
import { designSystemBody } from './designsystem.mjs'
import { overviewBody } from './overview.mjs'

const HERE = new URL('.', import.meta.url).pathname
const OUT = join(HERE, '../project/')
const REPO = join(HERE, '../../../../../')
const args = process.argv.slice(2)
const CHECK = args.includes('--check')
const ONLY = args.includes('--only') ? args[args.indexOf('--only') + 1] : null

const catalog = JSON.parse(readFileSync(join(REPO, 'src/templates/catalog.json'), 'utf8'))
const heights = existsSync(join(HERE, 'heights.json')) ? JSON.parse(readFileSync(join(HERE, 'heights.json'), 'utf8')) : {}
const scenes = []
for (const f of readdirSync(join(HERE, 'scenes')).filter((f) => f.endsWith('.mjs')).sort()) {
  const s = (await import(join(HERE, 'scenes', f))).default
  if (!ONLY || s.slug === ONLY) scenes.push(s)
}
scenes.sort((a, b) => Object.keys(catalog).indexOf(a.slug) - Object.keys(catalog).indexOf(b.slug))

const W = { ds: 1736, desktop: 1376, dark: 1376, mobile: 640, main: 3000 }
const problems = []
const sizes = {}

const board = ({ title, w, h, body, css = '', accent }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${esc(title)}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
${FONTS}
<style>${BOARD_CSS}${APP_CSS}${css}</style>
</helmet>
<div class="root" style="width:${w}px;height:${h}px${accent ? ';--acc:{{accent}}' : ''}">
<div class="content" style="display:flex;flex-direction:column;gap:40px">
${body}
</div>
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='${JSON.stringify({ ...(accent ? { accent: { editor: 'color', default: accent.value, options: accent.options } } : {}), $preview: { width: w, height: h } }).replace(/'/g, '&#39;').replace(/&(?!#39;)/g, '&amp;')}'>
class Component extends DCLogic {
  renderVals() {
    return {${accent ? ` accent: this.props.accent ?? '${accent.value}' ` : ''}};
  }
}
</script>
</body>
</html>
`

// `f.chips`: proposed chips drawn beside the frame label rather than inside the page, where drawing them
// would add a row the live page does not have.
const frame = (f, scheme, width, fc = '') => `<div class="fl">${f.chips ? '<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">' : ''}<span class="fl-l">${esc(f.label)} · ${width === 390 ? '390' : '1280'} · ${scheme}</span>${f.chips ? `${f.chips}</div>` : ''}<div class="f ${width === 390 ? 'fm' : 'fd'} ${scheme}${fc ? ' ' + fc : ''}" style="height:${f.h}px;--sv-primary:var(--acc)">${f.html()}</div></div>`

// A question names its board by id, or by the title suffix `<Screen> · dark` / `<Screen> · 390`.
const boardId = (name) => name.replace(/ · dark$/, 'Dark').replace(/ · 390$/, 'Mobile')
const questionsFor = (scene, id) => scene.questions.filter((q) => boardId(q.board) === id)
const qCards = (qs) => qs.length ? `<div class="qs">${qs.map((q) => `<div class="q"><span class="q-n">Question ${q.n} · open</span><span class="q-t">${esc(q.q)}</span><span class="q-o">${esc(q.options)}</span></div>`).join('')}</div>` : ''

const boards = {}
const order = []
const notes = {}

function audit(file, html, scene, catalogueTypes, drawnProposed) {
  const kits = [...html.matchAll(/data-kit="([a-z-]+)"/g)].map((m) => m[1])
  for (const k of new Set(kits)) if (!catalogueTypes.has(k)) problems.push(`${file}: data-kit="${k}" is not a catalogue type`)
  for (const m of html.matchAll(/data-proposed="([^"]+)"/g)) drawnProposed.add(m[1].replace(/&amp;/g, '&'))
  const text = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/--acc:\{\{accent\}\}/g, '')
  for (const leak of ['{{', 'undefined', '[object Object]', 'NaN']) if (text.includes(leak)) problems.push(`${file}: leak "${leak}"`)
  const bytes = Buffer.byteLength(html)
  sizes[file] = bytes
  if (bytes > 150_000) problems.push(`${file}: ${bytes} bytes > 150 KB`)
  return [...new Set(kits)]
}

const put = (file, html) => { mkdirSync(join(OUT, file, '..'), { recursive: true }); writeFileSync(join(OUT, file), html) }
// Board stems must be unique across the whole canvas, and every template has a `DesignSystem`
// and most a `Home`, so the stem carries the template: `crm/CrmDeals.dc.html`.
const pascal = (slug) => slug.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join('')
const hOf = (file, est) => Math.max(40, Math.min(8000, heights[file] ?? est))

// ─── per-template pages ─────────────────────────────────────────────────
const writes = []
const kitsBySlug = {}
for (const scene of scenes) {
  const d = loadDesign(scene.slug)
  const catalogueTypes = new Set([...(d.ext.catalogue ?? []).map((c) => c.type)].filter(Boolean))
  const drawnProposed = new Set()
  const css = frameCss(d, scene.density ?? 'compact')
  const light = { value: d.light.primary.hex, options: [d.light.primary.hex, d.light['primary-hover']?.hex, '#131313'].filter(Boolean) }
  const dark = { value: d.dark.primary.hex, options: [d.dark.primary.hex, d.dark['primary-hover']?.hex, '#ededed'].filter(Boolean) }
  const list = [{ id: 'DesignSystem', title: `${scene.name} · DesignSystem`, kind: 'ds' }, ...scene.boards]
  const kits = new Set()
  let x = 0, y = 0, rowH = 0
  list.forEach((b, idx) => {
    const file = `${scene.slug}/${pascal(scene.slug)}${b.id}.dc.html`
    const w = W[b.kind]
    let body, estH, acc
    if (b.kind === 'ds') { body = designSystemBody(scene, d); estH = 5200; acc = null }
    else {
      const scheme = b.kind === 'dark' ? 'dark' : 'light'
      acc = scheme === 'dark' ? dark : light
      const fw = b.kind === 'mobile' ? 390 : 1280
      body = `<header class="bh"><span class="bh-o">${esc(scene.slug)} · ${esc(b.route)} · ${esc(b.kind === 'mobile' ? 'mobile 390' : b.kind === 'dark' ? 'desktop 1280 · dark' : 'desktop 1280')}</span>
<h1 class="bh-t">${esc(b.title.replace(/^[^·]+· /, ''))}</h1>
<p class="bh-p">${code(b.purpose)}</p>
<div class="kits">{{KITS}}</div></header>
${qCards(questionsFor(scene, b.id))}
${b.frames.map((f) => frame(f, scheme, fw, scene.frameClass)).join('\n')}`
      estH = 48 * 2 + 260 + b.frames.reduce((a, f) => a + f.h + 70, 0)
    }
    const kitList = [...new Set([...body.matchAll(/data-kit="([a-z-]+)"/g)].map((m) => m[1]))].sort()
    kitList.forEach((k) => kits.add(k))
    body = body.replace('{{KITS}}', kitList.map((k) => `<span class="kit">${k}</span>`).join(''))
    const h = hOf(file, estH)
    // Part stylesheets travel only with the boards that draw the part (lib.mjs PARTS_CSS).
    const extra = Object.entries(PARTS_CSS).filter(([k]) => new RegExp(`class="[^"]*\\b${k.slice(1)}\\b`).test(body)).map(([, c]) => c).join('\n')
    const html = board({ title: b.title, w, h, body, css: extra ? `${css}${extra}\n` : css, accent: acc })
    audit(file, html, scene, catalogueTypes, drawnProposed)
    writes.push([file, html])
    if (idx > 0 && idx % 4 === 0) { x = 0; y += rowH + 120; rowH = 0 }
    boards[file] = { x, y, w, h, title: b.title.slice(0, 60), page: scene.slug }
    order.push(file)
    x += w + 80
    rowH = Math.max(rowH, h)
  })
  const listed = new Set(scene.requests.map(([l]) => l))
  for (const p of drawnProposed) if (!listed.has(p)) problems.push(`${scene.slug}: "· proposed" chip "${p}" is not in scene.requests`)
  for (const l of listed) if (!drawnProposed.has(l)) problems.push(`${scene.slug}: request "${l}" is never drawn`)
  for (const q of scene.questions) if (!list.some((b) => b.id === boardId(q.board))) problems.push(`${scene.slug}: question ${q.n} names board "${q.board}", which does not exist`)
  kitsBySlug[scene.slug] = [...kits].sort()
  const bottom = y + rowH
  notes[`t-${scene.slug}`] = { x: 0, y: -300, text: scene.name, kind: 'title1', maxW: 4 * (W.desktop + 80), page: scene.slug }
  if (scene.questions.length) notes[`q-${scene.slug}`] = { x: 0, y: bottom + 160, maxW: 1400, page: scene.slug, text: `Choices left open · ${scene.name}\n\n` + scene.questions.map((q) => `${q.n}. ${q.q} → ${q.board}\n   ${q.options}`).join('\n') }
  if (scene.requests.length) notes[`r-${scene.slug}`] = { x: 1560, y: bottom + 160, maxW: 1400, page: scene.slug, text: `Drawn ahead of the engine · ${scene.name}. Each dashed chip ending in "· proposed" names something no config expresses yet.\n\n` + scene.requests.map(([l, why]) => `${l} — ${why}`).join('\n\n') }
}

// ─── overview ────────────────────────────────────────────────────────────
const mainFile = 'Main.dc.html'
const mainH = hOf(mainFile, 2200)
const mainHtml = board({ title: 'Sovrium Templates — overview', w: W.main, h: mainH, body: overviewBody({ catalog, scenes }) })
audit(mainFile, mainHtml, null, new Set(), new Set())
writes.unshift([mainFile, mainHtml])
boards[mainFile] = { x: 0, y: 0, w: W.main, h: mainH, title: 'Overview', page: 'overview' }
order.unshift(mainFile)

// What the editor adds on a re-save is kept: a note's width (`w`) and the index's `attachments`.
const prior = existsSync(join(OUT, 'canvas.json')) ? JSON.parse(readFileSync(join(OUT, 'canvas.json'), 'utf8')) : {}
for (const [id, n] of Object.entries(notes)) {
  const was = prior.notes?.[id]
  if (was?.w != null) n.w = was.w
  if (was && !n.kind && was.maxW == null) delete n.maxW // the editor keeps a sticky to its `w`
}
const canvas = {
  v: 3,
  // Kept as read: the type's instructions say `createdOnFiles` is preserved, so a rebuild reuses
  // the stamp of the committed index and only a first build writes a new one.
  createdOnFiles: (existsSync(join(OUT, 'canvas.json')) && JSON.parse(readFileSync(join(OUT, 'canvas.json'), 'utf8')).createdOnFiles) || { v: 1, at: new Date().toISOString().replace(/\.\d+Z$/, 'Z') },
  title: 'Sovrium Templates',
  launch: { view: 'canvas', page: 'overview' },
  pages: [{ id: 'overview', name: 'Overview' }, ...scenes.map((s) => ({ id: s.slug, name: catalog[s.slug].name }))],
  boards,
  order,
  notes,
  designSystems: [],
  ...(prior.attachments ? { attachments: prior.attachments } : {}),
}
for (const [f, b] of Object.entries(boards)) {
  if (!/^([A-Za-z0-9_][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_][A-Za-z0-9_.-]*\.dc\.html$/.test(f)) problems.push(`${f}: path segment shape`)
  if (b.w < 40 || b.w > 8000 || b.h < 40 || b.h > 8000) problems.push(`${f}: size out of 40–8000`)
  if (!canvas.pages.some((p) => p.id === b.page)) problems.push(`${f}: page ${b.page} unknown`)
}
const stems = order.map((f) => f.split('/').pop())
if (new Set(stems).size !== stems.length) {
  problems.push('duplicate board stems: ' + stems.filter((s, i) => stems.indexOf(s) !== i).join(', '))
}
const json = JSON.stringify(canvas, null, 1)
const total = writes.reduce((a, [, h]) => a + Buffer.byteLength(h), 0) + Buffer.byteLength(json)
if (total > 12_000_000) problems.push(`total ${total} bytes > 12 MB`)

if (problems.length && CHECK) { console.error(problems.join('\n')); process.exit(1) }
if (!ONLY) rmSync(OUT, { recursive: true, force: true })
for (const [f, h] of writes) put(f, h)
writeFileSync(join(OUT, 'canvas.json'), json)

console.log(`boards ${order.length} · total ${(total / 1024).toFixed(0)} KB${total > 8_000_000 ? ' (over the 8 MB soft cap)' : ''}`)
for (const [f, n] of Object.entries(sizes)) console.log(`  ${f.padEnd(34)} ${(n / 1024).toFixed(1).padStart(7)} KB  h=${boards[f].h}`)
for (const [s, k] of Object.entries(kitsBySlug)) console.log(`  kits ${s}: ${k.join(' ')}`)
if (problems.length) { console.error('\nPROBLEMS\n' + problems.join('\n')); process.exitCode = 1 }
