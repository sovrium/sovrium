((sel, idx) => {
  const root = [...document.querySelectorAll(sel)][idx ?? 0]; if (!root) return 'null'
  const cv = document.createElement('canvas').getContext('2d')
  const hex = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = '#000'; cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); const d = cv.getImageData(0, 0, 1, 1).data; return d[3] === 0 ? 'transparent' : d[3] < 255 ? `rgba(${d[0]},${d[1]},${d[2]},${(d[3] / 255).toFixed(2)})` : '#' + [d[0], d[1], d[2]].map((x) => x.toString(16).padStart(2, '0')).join('') }
  // The roles are the page's own utility layer (`--color-<name>`: shadcn's variables and the Sovrium
  // extensions an app declares); one the page does not define stays a literal colour.
  const ROLES = ['foreground', 'muted-foreground', 'foreground-subtle', 'foreground-disabled', 'primary', 'primary-foreground', 'primary-subtle', 'primary-subtle-foreground', 'destructive', 'warning', 'success', 'info', 'muted', 'card', 'background', 'border', 'background-inset', 'card-foreground', 'popover-foreground', 'accent', 'accent-foreground', 'secondary', 'secondary-foreground', 'input', 'ring', 'sidebar', 'sidebar-foreground', 'sidebar-accent', 'sidebar-accent-foreground', 'sidebar-border', 'chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5']
  const probe = document.createElement('span'); root.appendChild(probe)
  const roleHexOf = (r) => { probe.style.color = 'rgb(1, 2, 3)'; probe.style.color = `var(--color-${r}, rgb(1, 2, 3))`; const c = getComputedStyle(probe).color; return c === 'rgb(1, 2, 3)' ? null : hex(c) }
  const roleHex = {}; for (const r of ROLES) { const h = roleHexOf(r); if (h && !roleHex[h]) roleHex[h] = r }
  // A surface colour prefers a surface role when two roles share a value (white is both bg-raised and primary-fg).
  const BG = ['card', 'background', 'muted', 'background-inset', 'border', 'primary', 'primary-subtle', ...ROLES]
  const roleBg = {}; for (const r of BG) { const h = roleHexOf(r); if (h && !roleBg[h]) roleBg[h] = r }
  probe.remove()
  // A translucent paint (`bg-muted/60`) is its role at an opacity: kept as a mix, so the dark frame repaints it too.
  const tr = (h, map) => { const m = h.match(/^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/); if (!m) return null; const rgb = m.slice(1, 4).map(Number); const near = Object.keys(map).find((k) => /^#[0-9a-f]{6}$/.test(k) && [1, 3, 5].every((i, j) => Math.abs(parseInt(k.slice(i, i + 2), 16) - rgb[j]) <= 3)); return near ? `color-mix(in srgb,var(--${map[near]}) ${Math.round(+m[4] * 100)}%,transparent)` : null }
  const C = (c) => { if (!c || c === 'none') return c; if (c.startsWith('url')) return 'none'; const h = hex(c); return h === 'transparent' ? 'transparent' : roleHex[h] ? `var(--${roleHex[h]})` : tr(h, roleHex) ?? h }
  const CB = (c) => { if (!c || c === 'none') return c; const h = hex(c); return h === 'transparent' ? 'transparent' : roleBg[h] ? `var(--${roleBg[h]})` : tr(h, roleBg) ?? h }
  const fam = (f) => { const h = f.split(',')[0].replace(/["']/g, '').trim(); return h.startsWith('Geist Mono') ? 'var(--font-mono)' : h.startsWith('Geist') ? 'var(--font-sans)' : h === 'ui-monospace' ? 'ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace' : h.includes('Mono') ? 'var(--font-mono)' : 'var(--font-sans)' }
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const SVGATTR = ['d', 'cx', 'cy', 'r', 'x', 'y', 'width', 'height', 'x1', 'y1', 'x2', 'y2', 'points', 'transform', 'viewBox', 'text-anchor', 'dominant-baseline', 'rx', 'ry', 'dx', 'dy', 'preserveAspectRatio', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'fill-rule', 'opacity', 'fill-opacity', 'stroke-opacity', 'stroke-width']
  const out = (e, parentStyle) => {
    if (e.nodeType === 3) return esc(e.textContent)
    if (e.nodeType !== 1) return ''
    const s = getComputedStyle(e)
    if (s.display === 'none' || e.tagName === 'SCRIPT' || e.tagName === 'STYLE') return ''
    const tag = e.tagName.toLowerCase()
    const isSvg = e instanceof SVGElement
    const at = []
    if (!isSvg && e.getAttribute('aria-label')) at.push(`aria-label="${esc(e.getAttribute('aria-label'))}"`)
    // A live `data-table` / `data-timeline` is what a board stamps `table` / `timeline` (the stamp vocabulary).
    if (e.dataset?.componentType && !['text', 'icon'].includes(e.dataset.componentType)) at.push(`data-kit="${({ 'data-table': 'table', 'data-timeline': 'timeline' })[e.dataset.componentType] ?? e.dataset.componentType}"`)
    if (isSvg) {
      for (const a of SVGATTR) if (e.hasAttribute(a)) at.push(`${a}="${esc(e.getAttribute(a))}"`)
      if (tag === 'svg') at.push('xmlns="http://www.w3.org/2000/svg"')
      const st = []
      const fill = s.fill, stroke = s.stroke
      if (tag !== 'svg' && tag !== 'g') { st.push(`fill:${C(fill)}`); if (stroke && stroke !== 'none') st.push(`stroke:${C(stroke)}`) }
      if (tag === 'text' || tag === 'tspan') st.push(`font:${s.fontWeight} ${s.fontSize} ${fam(s.fontFamily)}`)
      if (tag === 'svg') { const r = e.getBoundingClientRect(); st.push(`display:block;width:${r.width}px;height:${r.height}px;overflow:visible`) }
      if (st.length) at.push(`style="${st.join(';')}"`)
    } else {
      const r = e.getBoundingClientRect()
      const st = []
      const disp = s.display
      st.push(`display:${disp}`)
      if (disp.includes('flex')) { if (s.flexDirection !== 'row') st.push(`flex-direction:${s.flexDirection}`); if (s.alignItems !== 'normal') st.push(`align-items:${s.alignItems}`); if (s.justifyContent !== 'normal') st.push(`justify-content:${s.justifyContent}`); if (s.flexWrap !== 'nowrap') st.push(`flex-wrap:${s.flexWrap}`); if (s.rowGap !== 'normal' || s.columnGap !== 'normal') st.push(`gap:${s.rowGap === 'normal' ? 0 : s.rowGap} ${s.columnGap === 'normal' ? 0 : s.columnGap}`) }
      if (disp.includes('grid')) st.push(`grid-template-columns:${s.gridTemplateColumns};gap:${s.rowGap} ${s.columnGap}`)
      if (s.position !== 'static') st.push(`position:${s.position};top:${s.top};left:${s.left}`)
      if (disp.startsWith('table')) { if (disp === 'table') st.push(`width:${r.width}px;border-collapse:${s.borderCollapse};border-spacing:${s.borderSpacing}`) }
      else if (!disp.startsWith('inline') || disp === 'inline-block' || disp === 'inline-flex') st.push(`width:${r.width}px;height:${r.height}px;flex:none`)
      if (disp === 'table-row') st.push(`height:${r.height}px`)
      // user-agent margins and paddings (figure, p, headings, lists) are reset unless the page set them
      const ua = ['figure', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'dl', 'dd', 'pre', 'blockquote', 'fieldset', 'menu', 'figcaption'].includes(tag)
      for (const [k, v] of [['padding', s.padding], ['margin', s.margin]]) if (v !== '0px') st.push(`${k}:${v}`); else if (ua) st.push(`${k}:0`)
      if (s.borderTopWidth !== '0px' || s.borderBottomWidth !== '0px' || s.borderLeftWidth !== '0px' || s.borderRightWidth !== '0px') st.push(`border-style:solid;border-width:${s.borderTopWidth} ${s.borderRightWidth} ${s.borderBottomWidth} ${s.borderLeftWidth};border-color:${CB(s.borderTopColor)}`)
      if (s.borderRadius !== '0px') st.push(`border-radius:${s.borderRadius}`)
      if (s.backgroundColor !== 'rgba(0, 0, 0, 0)') st.push(`background:${CB(s.backgroundColor)}`)
      if (s.boxShadow !== 'none') st.push(`box-shadow:${s.boxShadow}`)
      const ps = parentStyle
      // tags the user agent styles on their own (headings, th, b, code, controls, links) always carry their colour and face
      const own = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'th', 'b', 'strong', 'em', 'i', 'small', 'code', 'pre', 'kbd', 'samp', 'button', 'input', 'select', 'textarea', 'a', 'label', 'mark', 'sub', 'sup'].includes(tag)
      if (!ps || ps.color !== s.color || own) st.push(`color:${C(s.color)}`)
      if (!ps || ps.fontWeight !== s.fontWeight || ps.fontSize !== s.fontSize || ps.lineHeight !== s.lineHeight || ps.fontFamily !== s.fontFamily || ps.fontStyle !== s.fontStyle || own) st.push(`font:${s.fontStyle === 'italic' ? 'italic ' : ''}${s.fontWeight} ${s.fontSize}/${s.lineHeight} ${fam(s.fontFamily)}`)
      if (s.textTransform !== 'none' && (!parentStyle || parentStyle.textTransform !== s.textTransform)) st.push(`text-transform:${s.textTransform}`)
      if (s.letterSpacing !== 'normal' && (!parentStyle || parentStyle.letterSpacing !== s.letterSpacing)) st.push(`letter-spacing:${s.letterSpacing}`)
      if (s.whiteSpace !== 'normal' && (!parentStyle || parentStyle.whiteSpace !== s.whiteSpace)) st.push(`white-space:${s.whiteSpace}`)
      if (s.textAlign !== 'start' && s.textAlign !== 'left' && (!parentStyle || parentStyle.textAlign !== s.textAlign)) st.push(`text-align:${s.textAlign}`)
      if (s.overflow !== 'visible') st.push(`overflow:${s.overflow}`)
      if (s.textOverflow === 'ellipsis') st.push('text-overflow:ellipsis')
      if (s.textDecorationLine !== 'none') st.push(`text-decoration:${s.textDecorationLine}`)
      if (s.opacity !== '1') st.push(`opacity:${s.opacity}`)
      // a form control carries user-agent paint (ButtonFace, padding, border): reset what the page did not set
      if (['button', 'input', 'select', 'textarea'].includes(tag)) { if (s.backgroundColor === 'rgba(0, 0, 0, 0)') st.push('background:transparent'); if (s.padding === '0px') st.push('padding:0'); if (s.borderTopWidth === '0px' && s.borderBottomWidth === '0px' && s.borderLeftWidth === '0px' && s.borderRightWidth === '0px') st.push('border:0'); if (s.margin === '0px') st.push('margin:0') }
      at.push(`style="${st.join(';')}"`)
    }
    const t = isSvg ? tag : (['button', 'a', 'label', 'img'].includes(tag) ? (tag === 'a' ? 'span' : tag === 'button' ? 'button' : 'span') : tag === 'select' ? 'span' : tag)
    if (tag === 'input' || tag === 'textarea') return `<${tag}${at.length ? ' ' + at.join(' ') : ''} tabindex="-1"${tag === 'input' && e.placeholder ? ` placeholder="${esc(e.placeholder)}"` : ''}>${tag === 'textarea' ? '</textarea>' : ''}`
    if (tag === 'select') at.push('data-select')
    // a select shows its chosen option's label; an empty one is still a control (a hidden input marks it)
    // a select paints its chosen option's label (generated content, as the page's is no text run of its own)
    if (tag === 'select' && e.selectedOptions?.[0]?.textContent?.trim()) at.push(`data-label="${esc(e.selectedOptions[0].textContent.trim())}"`)
    const kids = tag === 'select' ? '<input type="hidden">' : [...e.childNodes].map((n) => out(n, s)).join('')
    return `<${t}${at.length ? ' ' + at.join(' ') : ''}${t === 'button' ? ' type="button"' : ''}>${kids}</${t}>`
  }
  const r = root.getBoundingClientRect()
  return JSON.stringify({ w: Math.round(r.width), h: Math.round(r.height), html: out(root).replace(/^<(\w+)/, '<$1 class="fz"') })
})
