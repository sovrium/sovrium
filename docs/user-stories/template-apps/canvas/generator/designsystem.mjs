// The DesignSystem board (1736 wide): the app's design system as the engine paints it — shadcn/ui's
// variables (base-nova, the pinned registry snapshot) with this template's `design.colors` repaints
// on top, the Sovrium extensions it declares, type, shadcn's `--radius` scale, elevation, the density
// ladder (a Sovrium extension), the voice card, and one option strip per open question the scene
// routes to this board. Everything is read from `loadDesign()` — i.e. from the engine's export of the
// fragment and the engine's own view of the snapshot — except what neither carries (the fragment's
// ramps, density), which is read from the fragment and labelled so.

import { esc, code } from './lib.mjs'
import { SHADCN, EXTENSIONS, varOf, contrast, color } from './tokens.mjs'
import { badge, button } from './parts.mjs'

const H2 = (t, sub = '') => `<div class="col" style="gap:4px"><h2 style="margin:0;font:600 26px/1.2 'Geist',sans-serif;color:#131313">${esc(t)}</h2>${sub ? `<p style="margin:0;font:14px/1.5 'Geist',sans-serif;color:#454545;max-width:1100px">${code(sub)}</p>` : ''}</div>`
const mono = (s, c = '#5c5c5c') => `<span style="font:12px/1.4 'Geist Mono',monospace;color:${c}">${esc(s)}</span>`
const sec = (inner) => `<section class="col" style="display:flex;flex-direction:column;gap:18px;padding-top:32px;border-top:1px solid #d3d3d3">${inner}</section>`
const sw = (c, w = 40) => `<span style="width:${w}px;height:28px;border-radius:5px;background:${c.css};border:1px solid rgba(0,0,0,.1);flex:none"></span>`
const hexOf = (c) => (c.alpha < 1 ? `${c.hex} · ${Math.round(c.alpha * 100)}%` : c.hex)

// The family each shadcn variable belongs to, and the ground a foreground is read on.
const FAMILY = [
  ['Surfaces', ['background', 'card', 'popover', 'muted', 'secondary', 'accent']],
  ['Text', ['foreground', 'card-foreground', 'popover-foreground', 'muted-foreground', 'secondary-foreground', 'accent-foreground']],
  ['Action and consequence', ['primary', 'primary-foreground', 'destructive']],
  ['Lines', ['border', 'input', 'ring']],
  ['Data', ['chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5']],
  ['Sidebar', SHADCN.filter((k) => k.startsWith('sidebar'))],
]
const GROUND = {
  foreground: 'background', 'card-foreground': 'card', 'popover-foreground': 'popover', 'muted-foreground': 'background',
  'secondary-foreground': 'secondary', 'accent-foreground': 'accent', 'primary-foreground': 'primary',
  'sidebar-foreground': 'sidebar', 'sidebar-primary-foreground': 'sidebar-primary', 'sidebar-accent-foreground': 'sidebar-accent',
  'foreground-subtle': 'background', 'foreground-disabled': 'background', 'primary-subtle-foreground': 'primary-subtle',
  'destructive-foreground': 'destructive', success: 'background', warning: 'background', info: 'background',
}
const ratio = (set, k) => (GROUND[k] && set[GROUND[k]] && set[k].alpha === 1 ? `${contrast(set[k].hex, set[GROUND[k]].hex).toFixed(1)}:1 on ${GROUND[k]}${k === 'foreground-disabled' ? ' (disabled — exempt)' : ''}` : '')
const setBy = (src) => (src === 'shadcn' ? mono('shadcn default', '#8a5a00') : src.startsWith('engine') ? mono(src, '#8a5a00') : src.startsWith('→') ? mono(`not declared ${src}`, '#8a5a00') : mono(src, '#2f6b3a'))
const cell = (c, r) => `<span style="display:inline-flex;align-items:center;gap:10px">${sw(c)}${mono(hexOf(c))}${r ? mono(r, '#2f6b3a') : ''}</span>`
const TD = 'padding:8px 12px;border-bottom:1px solid #e3e3e3'
const th = (cols) => `<thead><tr>${cols.map((h) => `<th style="text-align:left;padding:0 12px 8px 0;font:500 12px 'Geist Mono',monospace;color:#5c5c5c;border-bottom:1px solid #131313">${h}</th>`).join('')}</tr></thead>`

/** Default → this app: every shadcn variable the fragment repaints, beside the snapshot's value. */
function repaints(d) {
  const keys = SHADCN.filter((k) => d.light[k].src !== 'shadcn' || d.dark[k].src !== 'shadcn')
  if (!keys.length) return mono('The fragment repaints none of shadcn\'s variables: the template paints base-nova\'s neutral as shipped.')
  const DEF = (k, set) => color(set === 'light' ? d.defaults.light[k] : d.defaults.dark[k])
  return `<div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px 24px">${keys.map((k) => `<div class="col" style="gap:6px">${mono(`--${k}`, '#131313')}<span style="display:inline-flex;align-items:center;gap:6px">${sw(DEF(k, 'light'), 28)}<span style="font:12px 'Geist Mono',monospace;color:#8a8a8a">→</span>${sw(d.light[k], 28)}<span style="width:10px"></span>${sw(DEF(k, 'dark'), 28)}<span style="font:12px 'Geist Mono',monospace;color:#8a8a8a">→</span>${sw(d.dark[k], 28)}</span>${mono(`light · dark — ${d.declared[k] ? `design.colors.${d.declared[k]}` : 'design.darkColors'}`)}</div>`).join('')}</div>`
}

function variables(d) {
  const row = (k) => `<tr><td style="${TD};padding-left:0;font:500 13.5px 'Geist Mono',monospace;color:#131313;white-space:nowrap">--${esc(k)}</td><td style="${TD}">${setBy(d.light[k].src)}</td><td style="${TD}">${cell(d.light[k], ratio(d.light, k))}</td><td style="${TD};padding-right:0">${cell(d.dark[k], ratio(d.dark, k))}</td></tr>`
  return `<table style="width:100%;border-collapse:collapse">${th(['Variable', 'Set by', 'Light', 'Dark'])}<tbody>${FAMILY.map(([f, ks]) => `<tr><td colspan="4" style="padding:18px 0 6px;font:600 13px 'Geist',sans-serif;color:#131313">${f}</td></tr>${ks.map(row).join('')}`).join('')}</tbody></table>`
}

function extensions(d) {
  const keys = Object.keys(EXTENSIONS)
  const row = (k) => `<tr><td style="${TD};padding-left:0;font:500 13.5px 'Geist Mono',monospace;color:#131313;white-space:nowrap">--${esc(k)}</td><td style="${TD}">${setBy(d.light[k].src)}</td><td style="${TD}">${cell(d.light[k], ratio(d.light, k))}</td><td style="${TD};padding-right:0">${cell(d.dark[k], ratio(d.dark, k))}</td></tr>`
  return `<table style="width:100%;border-collapse:collapse">${th(['Design key', 'Set by', 'Light', 'Dark'])}<tbody>${keys.map(row).join('')}</tbody></table>`
}

function ramps(d) {
  if (!Object.keys(d.ramps).length) return ''
  return `<div style="display:grid;grid-template-columns:repeat(${Object.keys(d.ramps).length},minmax(0,1fr));gap:24px">${Object.entries(d.ramps).map(([name, r]) => `<div class="col" style="gap:6px">${mono(`ramps.${name} · 50 → 950 · the source the repaints were picked from; the engine does not emit it`)}<div style="display:grid;grid-template-columns:repeat(11,minmax(0,1fr));gap:3px">${Object.values(r).map((c) => `<span style="height:22px;border-radius:4px;background:${c.css};border:1px solid rgba(0,0,0,.06)"></span>`).join('')}</div></div>`).join('')}</div>`
}

function usage(d) {
  return Object.entries(d.colorRoles).map(([k, r]) => `<div class="q"><span class="q-n">${esc(k)} → --${esc(varOf(k) ?? k)}</span><span class="q-o">${esc(r.usage ?? '')}</span></div>`).join('')
}

function typeSteps(d, sample) {
  return Object.entries(d.type).map(([k, t]) => `<div style="display:grid;grid-template-columns:200px minmax(0,1fr);gap:24px;align-items:baseline;padding:10px 0;border-bottom:1px solid #e3e3e3">${mono(`${k} · ${t.size} / ${t.lineHeight} · ${t.weight}${t.letterSpacing ? ' · ' + t.letterSpacing : ''}${t.mono ? ' · mono' : ''}`)}
<span style="font-family:${t.mono ? "'Geist Mono',monospace" : "'Geist',sans-serif"};font-size:${t.size};line-height:${t.lineHeight};font-weight:${t.weight};letter-spacing:${t.letterSpacing ?? 'normal'};color:#131313;${k === 'overline' ? 'text-transform:uppercase' : ''}">${esc(sample[k] ?? k)}</span></div>`).join('')
}

// shadcn's radius scale: one `--radius`, every step a multiple of it (the engine's own @theme);
// a step the fragment declares (`design.radius.<step>`) replaces the computed one.
const RADIUS_STEPS = [['sm', 0.6], ['md', 0.8], ['lg', 1], ['xl', 1.4], ['2xl', 1.8]]

function specimens(d, x) {
  const declared = d.frag.radius ?? {}
  const r = RADIUS_STEPS.map(([k, m]) => `<div class="col" style="gap:6px;align-items:center"><div style="width:96px;height:64px;background:#fff;border:1px solid #cfcfcf;border-radius:${d.radius[k]}"></div>${mono(`${k} · ${d.radius[k]}`)}${mono(declared[k] ? `design.radius.${k}` : `--radius × ${m}`, declared[k] ? '#2f6b3a' : '#8a5a00')}</div>`).join('')
  const e = ['sm', 'md', 'lg'].map((k) => `<div class="col" style="gap:6px;align-items:center"><div style="width:120px;height:72px;background:#fff;border-radius:8px;box-shadow:${d.shadows[k]}"></div>${mono(`elevation.${k}`)}</div>`).join('')
  const den = Object.entries(d.density).map(([k, s]) => `<div class="col" style="gap:6px"><div class="f light" style="width:260px;border-radius:8px">${x.rows.slice(0, 2).map((t) => `<div style="padding:${s.rowY} 10px;border-bottom:1px solid var(--border);font-size:13px;display:flex;justify-content:space-between"><span>${t}</span><span class="mono" style="font-size:12px">${esc(x.rowFigure ?? '€')}</span></div>`).join('')}<div style="padding:8px 10px;display:flex;gap:6px"><span class="inp" style="height:${s.controlH};width:140px">Search</span><span class="btn btn-p" style="height:${s.buttonH}">Add</span></div></div>${mono(`density.${k} · row ${s.rowY} · field ${s.controlH} · button ${s.buttonH}${k === x.density ? ' · TARGET' : ''}`, k === x.density ? '#131313' : '#5c5c5c')}</div>`).join('')
  return `<div class="col" style="gap:12px">${mono(`Radius — shadcn's scale on --radius ${d.radiusBase}; the profile drawn is ${x.radiusName}`)}<div class="row" style="display:flex;gap:20px;flex-wrap:wrap">${r}</div></div>
<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:32px">
<div class="col" style="gap:12px">${mono(`Elevation — ${x.elevationName} (from $extensions.shadows)`)}<div style="display:flex;gap:16px;flex-wrap:wrap;padding:8px">${e}</div></div>
<div class="col" style="gap:12px">${mono('Density — a Sovrium extension of the shadcn set, read from the fragment (the export omits it)')}<div style="display:flex;flex-direction:column;gap:14px">${den}</div></div></div>`
}

function componentsStrip(x) {
  const f = (scheme) => `<div class="f ${scheme}" style="padding:20px;border-radius:10px;display:flex;flex-direction:column;gap:14px">
<div class="row" style="gap:8px">${x.buttons.map(([l, k, i]) => button(l, k, i)).join('')}</div>
<div class="row" style="gap:6px;flex-wrap:wrap">${x.badges.map(([l, t]) => badge(l, t)).join('')}</div>
<label class="col" style="gap:4px"><span class="lbl">${esc(x.field[0])}</span><span class="inp"><input type="text" value="${esc(x.field[1])}" aria-label="${esc(x.field[0])}"></span></label></div>`
  return `<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px">${f('light')}${f('dark')}</div>`
}

function voice(d) {
  const v = d.voice ?? {}
  const li = (xs) => (xs ?? []).map((x) => `<li style="font:14px/1.5 'Geist',sans-serif;color:#3d3d3d">${esc(x)}</li>`).join('')
  const tone = Object.entries(v.tone ?? {}).map(([k, t]) => `<div style="display:grid;grid-template-columns:110px minmax(0,1fr);gap:12px;padding:6px 0;border-bottom:1px solid #e3e3e3">${mono(k)}<span style="font:14px/1.5 'Geist',sans-serif;color:#3d3d3d">${esc(t)}</span></div>`).join('')
  return `<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:24px">
<div class="q"><span class="q-n">personality · pronoun ${esc(v.pronoun ?? '')}</span><span class="q-t">${esc((v.personality ?? []).join(' · '))}</span><span class="q-n" style="margin-top:8px">prefer</span><ul style="margin:0;padding-left:18px">${li(v.prefer)}</ul><span class="q-n" style="margin-top:8px">avoid</span><ul style="margin:0;padding-left:18px">${li(v.avoid)}</ul></div>
<div class="q" style="grid-column:span 2"><span class="q-n">tone for the five moments</span>${tone}<span class="q-n" style="margin-top:8px">principles</span><ul style="margin:0;padding-left:18px">${li(d.principles)}</ul></div></div>`
}

/** Option strips: one per open question routed to this board. */
function options(scene, d, x) {
  const qs = scene.questions.filter((q) => q.board === 'DesignSystem')
  const profiles = [['sharp', '2px', '4px', '6px'], ['standard', '4px', '8px', '12px'], ['soft', '8px', '12px', '16px']].map(([n, ...v]) => (n === x.radiusName ? [`${n} (drawn)`, d.radius.sm, d.radius.md, d.radius.lg] : [n, ...v]))
  const steps = x.density === 'compact' ? [['compact (drawn)', d.density.compact], ['cozy', d.density.cozy]] : [['compact', d.density.compact], [`${x.density} (drawn)`, d.density[x.density]]]
  const strip = {
    'Radius profile': () => profiles.map(([n, sm, md, lg]) => `<div class="col" style="gap:8px"><div class="f light" style="padding:14px;border-radius:10px;display:flex;gap:8px;align-items:center"><span class="btn btn-p" style="border-radius:${md}">${esc(x.primaryLabel)}</span><span class="badge" style="border-radius:${sm}">${esc(x.badgeLabel)}</span><span style="width:90px;height:44px;border:1px solid var(--border);border-radius:${lg};background:var(--card)"></span></div>${mono(n)}</div>`).join(''),
    [x.densityQuestion]: () => steps.map(([n, s]) => `<div class="col" style="gap:8px"><div class="f light" style="border-radius:10px">${x.rows.map((t) => `<div style="padding:${s.rowY} 12px;border-bottom:1px solid var(--border);font-size:13px">${t}</div>`).join('')}</div>${mono(n)}</div>`).join(''),
    [x.badgeQuestion]: () => `<div class="col" style="gap:8px"><div class="f light" style="padding:14px;border-radius:10px;display:flex;gap:6px">${x.outcomes.map(([t, tone]) => badge(t, tone)).join('')}</div>${mono('outline + dot (drawn)')}</div><div class="col" style="gap:8px"><div class="f light" style="padding:14px;border-radius:10px;display:flex;gap:6px">${x.outcomes.map(([t, tone]) => [t, { won: 'success', lost: 'destructive', warn: 'warning' }[tone]]).map(([t, v]) => `<span class="badge" style="background:var(--${v});color:#fff;border-color:transparent">${t}</span>`).join('')}</div>${mono('filled')}</div>`,
    ...(x.strips ? x.strips(d) : {}),
  }
  return qs.map((q) => `<div class="col" style="gap:10px"><div class="q-n">Question ${q.n} · open</div><div class="q-t">${esc(q.q)}</div><div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px">${(strip[q.q] ?? (() => ''))()}</div></div>`).join('')
}

export function designSystemBody(scene, d) {
  const x = scene.ds
  const hue = d.light.primary.oklch
  const repainted = SHADCN.filter((k) => d.light[k].src !== 'shadcn').length
  const ext = Object.keys(EXTENSIONS).filter((k) => d.light[k].src.startsWith('design.')).length
  return `<header class="bh"><span class="bh-o">${esc(scene.slug)} · DesignSystem · shadcn/ui base-nova · ${esc(d.valid)}</span>
<h1 class="bh-t">${esc(scene.name)} — design system</h1>
<p class="bh-p">shadcn/ui's variables as this app paints them: the pinned registry snapshot, repainted by the <code style="font-family:'Geist Mono',monospace">design</code> key in <code style="font-family:'Geist Mono',monospace">${esc(scene.slug)}/design/design.yaml</code>, read through the engine's own export (<code style="font-family:'Geist Mono',monospace">sovrium design-system --format json</code>), not from the YAML: ${repainted} of ${SHADCN.length} variables repainted, ${ext} Sovrium extensions declared, ${d.counts.darkDeclared} dark overrides, ${d.counts.type} type steps. Accent hue ${hue ? hue[2] : '—'}, one accent; ${esc(x.statesLine)}</p></header>
${sec(H2('From shadcn\'s neutral to this app', 'Each variable the `design` key repaints: shadcn\'s default, then this app\'s value, light then dark. Everything not shown paints base-nova\'s neutral as shipped.') + repaints(d) + ramps(d))}
${sec(H2('shadcn variables', 'All of them, light and dark, with the text contrast of each foreground on its ground. "shadcn default" = the fragment leaves it to the snapshot. A variable left out of `darkColors` takes shadcn\'s dark default, never its light value.') + variables(d))}
${sec(H2('Sovrium extensions', 'Design keys with no shadcn twin: the engine keeps them under their own name. One the fragment does not declare falls back to the shadcn variable the recipes read in its place.') + extensions(d))}
${sec(H2('What each colour is for', '`colorRoles` — the usage line the engine publishes beside each key, and the variable that key paints.') + `<div class="qs" style="max-width:none;grid-template-columns:repeat(3,minmax(0,1fr))">${usage(d)}</div>`)}
${sec(H2('Type', x.typeLine) + `<div class="col" style="gap:0">${typeSteps(d, x.sample)}</div>`)}
${sec(H2('Shape, depth, density') + specimens(d, x))}
${sec(H2('Components in both schemes', x.componentsLine) + componentsStrip(x))}${x.inherits ? '\n' + sec(H2('What it composes', x.inherits.line) + `<div class="qs" style="max-width:none;grid-template-columns:repeat(${x.inherits.rows.length},minmax(0,1fr))">${x.inherits.rows.map(([k, inh, ovr]) => `<div class="q"><span class="q-n">${esc(k)}</span><span class="q-t">Inherits</span><span class="q-o">${esc(inh)}</span><span class="q-t" style="margin-top:6px">Overrides</span><span class="q-o">${esc(ovr)}</span></div>`).join('')}</div>`) : ''}${x.extra ? x.extra.map((e) => '\n' + sec(H2(e.title, e.sub ?? '') + e.html(d))).join('') : ''}
${sec(H2('Voice') + voice(d))}
${scene.questions.some((q) => q.board === 'DesignSystem') ? sec(H2('Choices left open on this board') + options(scene, d, x)) : ''}`
}
