// Fragment → validate → `design-system --format json` → the shadcn/ui variables per scheme.
//
// The point of routing through the real CLI rather than reading the YAML directly: a board
// paints what the ENGINE would emit for this fragment, not what the author typed. A fragment
// that does not decode stops the build.
//
// The value layer is shadcn's (ADR-045): the engine emits shadcn's variables under shadcn's
// names (`--primary`, `--muted`, `--card`, `--chart-1`…, `--sidebar-*`, `--radius`) with the
// values of the pinned registry snapshot, and an app's `design.colors` repaints them through
// `DESIGN_COLOR_VARS` (`background-raised` → `--card`). Both are read from the engine's own
// generated module, so the boards follow the snapshot pin rather than a copy of it. A key with
// no shadcn twin (`success`, `primary-subtle`, `foreground-subtle`…) is a Sovrium extension: it
// keeps its own name (`--success`) and, when the fragment does not declare it, falls back to
// the nearest shadcn variable — the one the ported recipes read in its place.
//
// The dark scheme follows the engine's cascade: an authored light value sits in `:root`, the
// default dark layer in `html:is(.dark, …)`, so a shadcn variable the fragment leaves out of
// `darkColors` takes shadcn's DARK default, never its light value. An extension has no default
// dark layer, so it keeps its light value.
//
// What the export does NOT carry, and is therefore read from the
// fragment directly (the board says so on every group it concerns):
//   - `darkColors`  → exported as a separate, already cascaded document (`--mode dark`), so
//                     the values the fragment authored are read from the fragment itself
//   - `ramps`       → not exported, and not emitted by the engine either
//   - `density`     → not exported at all (a Sovrium extension of the shadcn set)
//   - letterSpacing and elevation → unmappable (elevation also under $extensions…shadows)

import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  DEFAULT_SHADCN_LIGHT_VALUES,
  DEFAULT_SHADCN_DARK_VALUES,
  DESIGN_COLOR_VARS,
} from '../../../../../src/domain/models/app/design/default-design.generated.ts'

const HERE = new URL('.', import.meta.url).pathname
const REPO = join(HERE, '../../../../../')
const BUILD = join(HERE, '.build')

/** Every colour variable the shadcn snapshot declares, in its order (`radius` is not a colour). */
export const SHADCN = Object.keys(DEFAULT_SHADCN_LIGHT_VALUES).filter((k) => k !== 'radius')

/**
 * The Sovrium extensions a fragment may declare (`design.colors` keys with no shadcn twin), and
 * the shadcn variable each falls back to when it is not declared: the utility the recipe ports
 * read in its place.
 */
export const EXTENSIONS = {
  'primary-hover': 'primary', 'primary-active': 'primary',
  'primary-subtle': 'accent', 'primary-subtle-foreground': 'accent-foreground',
  'background-inset': 'muted', 'foreground-subtle': 'muted-foreground',
  'foreground-disabled': 'muted-foreground', 'foreground-inverse': 'background',
  'destructive-foreground': 'primary-foreground',
  success: 'muted-foreground', warning: 'muted-foreground', info: 'muted-foreground',
}

/** The shadcn variable a `design.colors` key repaints, or the extension it names. */
export const varOf = (key) => DESIGN_COLOR_VARS[key] ?? (EXTENSIONS[key] ? key : undefined)

// ---------------------------------------------------------------- oklch → sRGB hex (no library)
const clamp01 = (x) => Math.min(1, Math.max(0, x))
const gamma = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)
const linRgb = (L, C, h) => {
  const a = C * Math.cos((h * Math.PI) / 180), b = C * Math.sin((h * Math.PI) / 180)
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b
  const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ]
}
function oklchToHex(L, C, h) {
  return '#' + linRgb(L, C, h).map((v) => Math.round(clamp01(gamma(v)) * 255).toString(16).padStart(2, '0')).join('')
}
const hexToLin = (hex) => [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })
const lum = (hex) => { const [r, g, b] = hexToLin(hex); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
export const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }

/** Any literal the fragment or the snapshot may hold (hex, `oklch(L C h)`, `oklch(L C h / a%)`) → { css, hex, oklch, alpha }. */
export const color = (v) => {
  const s = String(v).trim()
  const m = s.match(/^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*(?:\/\s*([\d.]+)(%?))?\s*\)$/)
  if (m) {
    const [L, C, h] = m.slice(1, 4).map(Number)
    const alpha = m[4] === undefined ? 1 : Number(m[4]) / (m[5] ? 100 : 1)
    return { css: s, hex: oklchToHex(L, C, h), oklch: [L, C, h], alpha }
  }
  if (/^#[0-9a-f]{6}$/i.test(s)) return { css: s, hex: s.toLowerCase(), oklch: null, alpha: 1 }
  throw new Error(`tokens: unsupported colour literal ${s}`)
}
const fromDtcg = (tok) => {
  const v = tok.$value
  if (v.colorSpace === 'oklch') { const [L, C, h] = v.components; return color(`oklch(${L} ${C} ${h}${v.alpha !== undefined && v.alpha !== 1 ? ` / ${v.alpha}` : ''})`) }
  if (v.hex) return color(v.hex)
  throw new Error('tokens: unsupported DTCG colour')
}

const run = (args) => {
  const p = Bun.spawnSync(['bun', 'run', 'src/cli/index.ts', ...args], { cwd: REPO, stdout: 'pipe', stderr: 'pipe' })
  const out = p.stdout.toString() + p.stderr.toString()
  if (p.exitCode !== 0) throw new Error(`sovrium ${args[0]} failed (${p.exitCode}):\n${out}`)
  return out
}

/** Load, validate and export one template's fragment. Cached per process. */
const CACHE = new Map()
export function loadDesign(slug) {
  if (CACHE.has(slug)) return CACHE.get(slug)
  const src = join(HERE, `../../${slug}/design/design.yaml`)
  if (!existsSync(src)) throw new Error(`tokens: ${slug}/design/design.yaml is missing`)
  const frag = Bun.YAML.parse(readFileSync(src, 'utf8'))
  mkdirSync(BUILD, { recursive: true })
  // `pages: []` is refused by AppSchema (minimum 1), so the wrapper omits the key entirely.
  const app = join(BUILD, `${slug}.app.json`)
  writeFileSync(app, JSON.stringify({ name: `${slug}-target`, version: '0.0.0', design: frag }, null, 1))
  const valid = run(['validate', app]).trim().split('\n').pop()
  const out = join(BUILD, `${slug}.design-system.json`)
  run(['design-system', app, '--format', 'json', '--output', out])
  const ds = JSON.parse(readFileSync(out, 'utf8'))
  const ext = ds.$extensions?.['com.sovrium.design-system'] ?? {}

  // 1. shadcn's defaults, light and dark, from the engine's generated view of the snapshot.
  const light = {}, dark = {}
  for (const k of SHADCN) {
    light[k] = { ...color(DEFAULT_SHADCN_LIGHT_VALUES[k]), src: 'shadcn' }
    dark[k] = { ...color(DEFAULT_SHADCN_DARK_VALUES[k]), src: 'shadcn' }
  }
  // 2. the repaints: every exported colour the engine maps onto a shadcn variable or keeps as an
  //    extension. A key it does neither with emits `--color-<key>` only and repaints nothing.
  //    The export names every colour by its shadcn variable and answers the engine's defaults too,
  //    so what the fragment authored is read off the fragment's own keys: only those are declared.
  const authored = {}
  for (const fk of Object.keys(frag.colors ?? {})) { const n = varOf(fk); if (n && frag.colors[fk] != null) authored[n] = fk }
  const declared = {}, unmapped = []
  for (const [k, tok] of Object.entries(ds.color ?? {})) {
    const n = varOf(k)
    if (!n) { unmapped.push(k); continue }
    const v = fromDtcg(tok)
    // An unauthored colour the engine answers at shadcn's own value is shadcn's, not a repaint.
    if (!authored[n] && light[n]?.src === 'shadcn' && light[n].hex === v.hex && light[n].alpha === v.alpha) continue
    light[n] = { ...v, src: authored[n] ? `design.colors.${authored[n]}` : 'engine default' }
    if (authored[n]) declared[n] = authored[n]
  }
  // The authored dark values. The export answers dark in its own `--mode dark` document, with
  // the cascade below already folded in, which would hide which values the fragment chose — so
  // they are read from the fragment. A declared dark block that lands nothing fails the build:
  // silently falling back to shadcn's dark defaults is how every board once lost its dark palette.
  const authoredDark = Object.entries(frag.darkColors ?? {}).filter(([, v]) => v != null)
  let landedDark = 0
  for (const [key, v] of authoredDark) {
    const n = varOf(key)
    if (!n) continue
    dark[n] = { ...color(String(v)), src: `design.darkColors.${key}` }
    landedDark++
  }
  if (authoredDark.length > 0 && landedDark === 0) {
    throw new Error(`tokens: ${slug} declares ${authoredDark.length} dark colour(s) and none reached a variable`)
  }
  // 3. the extensions the fragment leaves out: the nearest shadcn variable stands in.
  for (const [e, fb] of Object.entries(EXTENSIONS)) {
    if (!light[e]) light[e] = { ...light[fb], src: `→ --${fb}` }
    if (!dark[e]) dark[e] = declared[e] ? { ...light[e], src: `${light[e].src} (light kept)` } : { ...dark[fb], src: `→ --${fb}` }
  }
  const radiusBase = DEFAULT_SHADCN_LIGHT_VALUES.radius

  const rem = (t) => (t?.$value?.fontSize ? `${t.$value.fontSize.value}${t.$value.fontSize.unit}` : undefined)
  const type = Object.fromEntries(Object.entries(ds.typography ?? {}).map(([k, t]) => [k, { size: rem(t), weight: t.$value.fontWeight ?? 400, lineHeight: t.$value.lineHeight ?? 1.5, mono: JSON.stringify(t.$value.fontFamily ?? '').includes('Mono'), letterSpacing: frag.typeScale?.steps?.[k]?.letterSpacing }]))
  const radius = Object.fromEntries(Object.entries(ds.radius ?? {}).map(([k, t]) => [k, `${t.$value.value}${t.$value.unit}`]))
  const shadows = Object.fromEntries(Object.entries(ext.shadows ?? {}).map(([k, s]) => [k, s.value]))
  const ramps = Object.fromEntries(Object.entries(frag.ramps ?? {}).map(([n, r]) => [n, Object.fromEntries(Object.entries(r).map(([s, v]) => [s, color(v)]))]))
  const density = frag.density?.steps ?? {}
  const counts = { colors: Object.keys(declared).length, vars: Object.keys(light).length, darkDeclared: Object.keys(frag.darkColors ?? {}).length, type: Object.keys(type).length, radius: Object.keys(radius).length, shadows: Object.keys(shadows).length }
  const d = { slug, frag, ds, ext, valid, light, dark, declared, unmapped, radiusBase, defaults: { light: DEFAULT_SHADCN_LIGHT_VALUES, dark: DEFAULT_SHADCN_DARK_VALUES }, type, radius, shadows, ramps, density, counts, voice: ext.voice ?? frag.voice, principles: ext.principles ?? frag.principles ?? [], colorRoles: ext.colorRoles ?? frag.colorRoles ?? {} }
  CACHE.set(slug, d)
  return d
}

const px = (v, fallback) => v ?? fallback
/** The CSS custom properties of one scheme, on the `.f.light` / `.f.dark` frame classes: the
 *  shadcn variables and the extensions, under the names the live page uses. */
export function frameCss(d, step = 'compact') {
  const vars = (set) => Object.entries(set).map(([k, c]) => `--${k}:${c.css}`).join(';')
  const t = d.type, den = d.density[step] ?? { rowY: '5px', controlH: '36px', buttonH: '28px', gap: '7px', text: '11px' }
  const fam = d.ds.font ?? {}
  const shared = [
    `--font-sans:${(fam.sans?.$value ?? ["'Geist',sans-serif"]).join(',')}`,
    `--font-mono:${(fam.mono?.$value ?? ["'Geist Mono',monospace"]).join(',')}`,
    `--t-h1:${px(t.h1?.size, '1.375rem')}`, `--t-h2:${px(t.h2?.size, '1.0625rem')}`, `--t-h3:${px(t.h3?.size, '.875rem')}`,
    `--t-body:${px(t.body?.size, '.875rem')}`, `--t-small:${px(t.bodySmall?.size, '.8125rem')}`, `--t-caption:${px(t.caption?.size, '.75rem')}`, `--t-overline:${px(t.overline?.size, '.6875rem')}`,
    `--radius:${d.radiusBase}`, `--r-sm:${px(d.radius.sm, '4px')}`, `--r-md:${px(d.radius.md, '6px')}`, `--r-lg:${px(d.radius.lg, '8px')}`,
    `--sh-sm:${px(d.shadows.sm, 'none')}`, `--sh-md:${px(d.shadows.md, 'none')}`, `--sh-lg:${px(d.shadows.lg, 'none')}`,
    `--d-row-y:${den.rowY}`, `--d-control-h:${den.controlH}`, `--d-button-h:${den.buttonH}`, `--d-gap:${den.gap}`,
  ].join(';')
  // Mono-forward profile (headings in the mono face): emitted only when the export says so, so a
  // Geist-workhorse template's stylesheet is unchanged.
  const monoHeads = t.h1?.mono ? `.f .t-h1,.f .t-h2,.f .bar-t,.f .site-h .sb-app,.f .kb-h b{font-family:var(--font-mono);letter-spacing:-.01em}\n` : ''
  return `.f{${shared}}\n.f.light{${vars(d.light)}}\n.f.dark{${vars(d.dark)}}\n${monoHeads}`
}
