// Main.dc.html — the canvas at a glance: one row per drawn template, in catalogue order, with its
// boards, the design choices left open and the capabilities a board draws that no config expresses.

import { esc, code } from './lib.mjs'

const mono = (s, c = '#5c5c5c') => `<span style="font:12.5px/1.4 'Geist Mono',monospace;color:${c}">${esc(s)}</span>`

export function overviewBody({ catalog, scenes }) {
  const rows = scenes.map((s) => {
    const t = catalog[s.slug]
    return `<tr><td class="o0"><span class="o1"><span class="o2">${esc(t.name)}</span>${mono(s.slug)}</span></td>
<td class="o4">${esc(['DesignSystem', ...s.boards.map((b) => b.title.replace(/^[^·]+· /, ''))].join(' · '))}</td>
<td class="o5">${mono(String(s.questions.length), '#131313')}</td>
<td class="o6">${mono(String(s.requests.length), '#131313')}</td></tr>`
  }).join('')
  const asked = scenes.filter((s) => s.questions.length)
  const qs = asked.map((sc) => `<li class="o7"><span class="o8">${esc(sc.name)} ${mono(`${sc.questions.length} open`)}</span><ol class="o9">${sc.questions.map((q) => `<li class="o10"><span class="o11">${String(q.n).padStart(2, '0')}</span><span class="o12"><b class="o13">${esc(q.q)}</b> → ${esc(q.board)}</span></li>`).join('')}</ol></li>`).join('')
  const rq = scenes.flatMap((sc) => sc.requests.map(([l, why]) => [sc, l, why])).map(([sc, l, why]) => `<li class="o14"><span class="o15">${esc(l)} · proposed <span class="o16">— ${esc(sc.name)}</span></span><span class="o17">${code(why)}</span></li>`).join('')
  return `<style>.o0{padding:12px 16px 12px 0;border-bottom:1px solid #e3e3e3;vertical-align:top;white-space:nowrap}.o1{display:flex;flex-direction:column;gap:2px}.o2{font:600 16px 'Geist',sans-serif;color:#131313}.o3{padding:12px 16px;border-bottom:1px solid #e3e3e3;vertical-align:top}.o4{padding:12px 16px;border-bottom:1px solid #e3e3e3;vertical-align:top;font:14px/1.5 'Geist',sans-serif;color:#3d3d3d}.o5{padding:12px 16px;border-bottom:1px solid #e3e3e3;vertical-align:top;text-align:right}.o6{padding:12px 0 12px 16px;border-bottom:1px solid #e3e3e3;vertical-align:top;text-align:right}.o7{display:flex;flex-direction:column;gap:6px;padding:12px 0;border-bottom:1px solid #e3e3e3}.o8{font:600 17px 'Geist',sans-serif;color:#131313}.o9{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px}.o10{display:flex;gap:10px}.o11{font:500 12.5px 'Geist Mono',monospace;color:#5c5c5c;width:24px;flex:none}.o12{font:14px/1.45 'Geist',sans-serif;color:#3d3d3d}.o13{font-weight:600;color:#131313}.o14{display:flex;flex-direction:column;gap:4px;padding:10px 0;border-bottom:1px solid #e3e3e3}.o15{font:500 13px 'Geist Mono',monospace;color:#6b4500}.o16{color:#5c5c5c}.o17{font:14px/1.5 'Geist',sans-serif;color:#3d3d3d}.o18{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr) minmax(0,.8fr);gap:64px}.o19{display:flex;flex-direction:column;gap:22px}.o20{font:500 14px 'Geist Mono',monospace;color:#5c5c5c}.o21{margin:0;font:600 64px/1.02 'Geist',sans-serif;letter-spacing:-.03em;color:#131313}.o22{margin:0;font:19px/1.5 'Geist',sans-serif;color:#454545;max-width:900px}.o23{display:flex;gap:40px}.o24{display:flex;flex-direction:column;gap:6px}.o25{font:500 40px/1 'Geist Mono',monospace;letter-spacing:-.03em;color:#131313}.o26{font:14px 'Geist',sans-serif;color:#454545}.o27{width:100%;border-collapse:collapse;margin-top:8px}.o28{display:flex;flex-direction:column;gap:10px}.o29{margin:0;font:600 30px/1.2 'Geist',sans-serif;color:#131313}.o30{margin:0;padding:0;list-style:none}.o31{margin:0 0 6px;font:600 24px/1.2 'Geist',sans-serif;color:#131313}.o32{margin:0;font:14px/1.5 'Geist',sans-serif;color:#454545}</style><div class="o18">
<div class="o19">
<span class="o20">template design boards</span>
<h1 class="o21">Sovrium Templates</h1>
<p class="o22">One page per template. Each page holds its design system and the screens that prove its use-case, painted from its own design fragment through the engine's export. The look is each template's own.</p>
<div class="o23">${[[scenes.length, 'drawn'], [scenes.reduce((a, s) => a + s.boards.length + 1, 0), 'boards'], [scenes.reduce((a, s) => a + s.questions.length, 0), 'choices left open'], [scenes.reduce((a, s) => a + s.requests.length, 0), 'capabilities drawn ahead of the engine']].map(([n, l]) => `<div class="o24"><span class="o25">${n}</span><span class="o26">${l}</span></div>`).join('')}</div>
<table class="o27"><thead><tr>${['Template', 'Boards', 'Open', 'Ahead'].map((h, i) => `<th style="text-align:${i > 1 ? 'right' : 'left'};padding:0 ${i === 3 ? 0 : 16}px 8px ${i ? 16 : 0}px;font:500 12px 'Geist Mono',monospace;color:#5c5c5c;border-bottom:1px solid #131313">${h}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>
</div>
${qs ? `<div class="o28"><h2 class="o29">Choices left open</h2><ol class="o30">${qs}</ol></div>` : ''}
${rq ? `<div class="o24"><h2 class="o31">Drawn as "· proposed"</h2><p class="o32">No config key expresses these yet.</p><ul class="o30">${rq}</ul></div>` : ''}
</div>`
}
