/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How the page script names an element ([internal ref] D6): its ARIA role, explicit
 * or implied by its tag, and its accessible name (`aria-labelledby`,
 * `aria-label`, the field's label, `alt`, its text, `title`). WebKit exposes
 * no accessibility tree, so both are computed here on both backends.
 *
 * Sent to the page as its own source and handed to `installPageRuntime`, so it
 * references nothing outside its body; `norm` is the finding half's.
 */

/* eslint-disable sonarjs/cognitive-complexity, complexity, max-lines-per-function -- runs in the page, sent as its own source: one self-contained script whose naming rules follow the ARIA spec branch by branch */
/** The role and name helpers of the page script. Self-contained: sent to the page as its own source. */
export function pageNames(norm: (s: string | null | undefined) => string) {
  const INPUT_ROLES: Record<string, string> = {
    checkbox: 'checkbox',
    radio: 'radio',
    button: 'button',
    submit: 'button',
    reset: 'button',
    image: 'button',
    search: 'searchbox',
    range: 'slider',
    number: 'spinbutton',
    email: 'textbox',
    tel: 'textbox',
    text: 'textbox',
    url: 'textbox',
  }
  const TAG_ROLES: Record<string, string> = {
    BUTTON: 'button',
    TEXTAREA: 'textbox',
    H1: 'heading',
    H2: 'heading',
    H3: 'heading',
    H4: 'heading',
    H5: 'heading',
    H6: 'heading',
    IMG: 'img',
    TABLE: 'table',
    TR: 'row',
    TD: 'cell',
    TH: 'cell',
    UL: 'list',
    OL: 'list',
    LI: 'listitem',
    NAV: 'navigation',
    FORM: 'form',
    DIALOG: 'dialog',
    OPTION: 'option',
    OUTPUT: 'status',
    PROGRESS: 'progressbar',
    MAIN: 'main',
  }
  const roleOf = (el: Element): string => {
    const explicit = norm(el.getAttribute('role')).split(' ')[0]
    if (explicit !== undefined && explicit !== '') return explicit
    if (el.tagName === 'A') return el.hasAttribute('href') ? 'link' : ''
    if (el.tagName === 'SECTION') {
      const named = el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby')
      return named ? 'region' : ''
    }
    if (el.tagName === 'SELECT') {
      const select = el as HTMLSelectElement
      return select.multiple || select.size > 1 ? 'listbox' : 'combobox'
    }
    if (el.tagName === 'INPUT') {
      const input = el as HTMLInputElement
      const type = (input.getAttribute('type') ?? 'text').toLowerCase()
      if (type === 'switch') return 'switch'
      const role = INPUT_ROLES[type] ?? ''
      return role === 'textbox' && input.hasAttribute('list') ? 'combobox' : role
    }
    return TAG_ROLES[el.tagName] ?? ''
  }
  const byIds = (el: Element, attribute: string): string => {
    const ids = norm(el.getAttribute(attribute))
    if (ids === '') return ''
    return ids
      .split(' ')
      .map((id) => norm((el.getRootNode() as Partial<Document>).getElementById?.(id)?.textContent))
      .join(' ')
  }
  const UNREAD = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT'])
  /** Whether assistive technology is given nothing of `el`, nor of what it holds. */
  const withheld = (el: Element): boolean => {
    if (UNREAD.has(el.tagName) || el.hasAttribute('hidden')) return true
    if ((el.getAttribute('aria-hidden') ?? '').trim().toLowerCase() === 'true') return true
    const style = el.ownerDocument.defaultView?.getComputedStyle(el)
    return style !== undefined && (style.display === 'none' || style.visibility === 'hidden')
  }
  /** The text a node gives assistive technology: text hidden from it inside is left out. */
  const readerText = (node: Node): string => {
    if (node.nodeType === 3) return node.nodeValue ?? ''
    if (node.nodeType !== 1 || withheld(node as Element)) return ''
    return Array.from(node.childNodes).map(readerText).join('')
  }
  /** The text inside `el` a name is computed from, without what is hidden from assistive technology. */
  const contentOf = (el: Element): string => Array.from(el.childNodes).map(readerText).join('')
  const labelsOf = (el: Element): string => {
    const { labels } = el as HTMLInputElement
    return labels === null || labels === undefined
      ? ''
      : Array.from(labels)
          .map((label) => norm(contentOf(label)))
          .join(' ')
  }
  const nameOf = (el: Element): string => {
    const labelled = byIds(el, 'aria-labelledby')
    if (labelled !== '') return labelled
    const aria = norm(el.getAttribute('aria-label'))
    if (aria !== '') return aria
    const tag = el.tagName
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
      const type = (el.getAttribute('type') ?? '').toLowerCase()
      if (type === 'submit' || type === 'button' || type === 'reset') {
        return norm((el as HTMLInputElement).value)
      }
      const labels = labelsOf(el)
      if (labels !== '') return labels
      return norm(el.getAttribute('title') ?? el.getAttribute('placeholder'))
    }
    if (tag === 'IMG') return norm(el.getAttribute('alt') ?? el.getAttribute('title'))
    const text = norm(contentOf(el))
    return text !== '' ? text : norm(el.getAttribute('title'))
  }
  return { roleOf, byIds, nameOf }
}
/* eslint-enable sonarjs/cognitive-complexity, complexity, max-lines-per-function -- end of the page script */
