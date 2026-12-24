/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { installPageCovers } from './browser-page-covers-runtime'
import { installPageInputs } from './browser-page-inputs-runtime'
import { pageNames } from './browser-page-names-runtime'
import { installPageRuntime } from './browser-page-runtime'
import { toScriptLiteral } from './browser-script-literal'
import { hideSecretsIn } from './browser-secret-text'

/** What the outline page script answers: the page's title, its address and its outline. */
export interface OutlineRead {
  readonly title: string
  readonly href: string
  readonly body: string
}

/**
 * The reading half of the page script a model needs ([internal ref], the browser
 * agent and self-healing): an outline of what the page offers.
 *
 * The outline names every control by the role and accessible name a
 * `browser/run` locator uses, so what a model answers is a locator the driver
 * can resolve. A field holding a sensitive value — one typed from `$env` or a
 * credential, marked by the input half — or a password shows `***`, never
 * its value. Handed the secrets typed on this document, it hides each one
 * wherever it shows, as a picture's covers find it: on every line the part
 * that shows it reads `***` and the rest of the line stays, and a line whose
 * element a picture would cover but whose text does not hold the value whole
 * (a value spread over several fields, a text the page restyles) reads `***`
 * entirely. The page's title and address are hidden the same way.
 *
 * It lists what the page gives assistive technology: never what `display:
 * none`, `visibility: hidden`, the `hidden` attribute, a closed `<details>`,
 * `aria-hidden="true"` or `inert` withholds, nor anything inside it; always a
 * visually-hidden label, text moved off screen or made transparent. A control
 * is named by its accessible name, the one a `role` locator matches, even when
 * its own box is empty. Any other element whose own box is empty is not
 * described, but what it holds is: a page placed out of flow is still listed.
 *
 * Like {@link installPageRuntime}, it is sent to the page as its own source,
 * so it references nothing outside its body.
 */

/* eslint-disable sonarjs/cognitive-complexity, max-lines-per-function, complexity, max-statements, sovrium/no-double-assertion, unicorn/consistent-function-scoping, no-restricted-syntax -- runs in the page, sent as its own source: one self-contained imperative script reading the global the finding half installed */
/**
 * Add `outline` and `outlineOn` to `window.__sovrium`. Self-contained: sent as
 * its own source, with `hide` ({@link hideSecretsIn}) handed in as its own source.
 */
export function installPageOutline(
  hide: (text: string, secrets: readonly string[]) => string
): void {
  const core = (window as unknown as Record<string, unknown>)['__sovrium'] as Record<
    string,
    unknown
  >
  if (core['outline'] !== undefined) return
  const norm = core['norm'] as (s: string | null | undefined) => string
  const roleOf = core['roleOf'] as (el: Element) => string
  const nameOf = core['nameOf'] as (el: Element) => string
  const isVisible = core['isVisible'] as (el: Element) => boolean
  const coveredBy = core['coveredBy'] as (secrets: string[], own: string[]) => Element[]
  /**
   * The secrets of this outline, the plain texts the engine typed on the page,
   * and the elements a picture would cover for them.
   */
  const sought: { secrets: string[]; own: string[]; covered: Element[] } = {
    secrets: [],
    own: [],
    covered: [],
  }
  /** Whether a field still holds exactly a plain text the engine typed into it: shown as typed. */
  const isOwn = (el: Element): boolean =>
    el.hasAttribute('data-sovrium-own') &&
    !el.hasAttribute('data-sovrium-sensitive') &&
    sought.own.includes(String((el as HTMLInputElement).value ?? ''))
  /** `text` with every secret it shows read `***`. */
  const shown = (text: string): string => hide(text, sought.secrets)
  /** The node above `node`: its parent, or the host of the open shadow root it is. */
  const above = (node: Node): Node | null =>
    node.parentNode ?? (node.nodeType === 11 ? ((node as Partial<ShadowRoot>).host ?? null) : null)
  /** Whether `inner` is `outer` or sits inside it, across the open shadow roots between them. */
  const within = (outer: Element, inner: Node): boolean => {
    for (let node: Node | null = inner; node !== null; node = above(node)) {
      if (node === outer) return true
    }
    return false
  }
  /**
   * The text `el` shows, hidden: the secret's part reads `***`, or the whole
   * text when a picture would cover `el`, an element in it or one around it
   * (a value split over sibling elements is covered by the one holding them
   * all) and the text does not hold the value whole.
   */
  const shownOf = (text: string, el: Element): string => {
    const hidden = shown(text)
    if (hidden !== text || text === '' || sought.covered.length === 0) return hidden
    return sought.covered.some((c) => within(el, c) || within(c, el)) ? '***' : text
  }
  const CONTROLS = new Set([
    'button',
    'link',
    'textbox',
    'searchbox',
    'combobox',
    'listbox',
    'checkbox',
    'radio',
    'switch',
    'slider',
    'spinbutton',
    'tab',
    'menuitem',
    'option',
  ])
  const SKIPPED = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'HEAD', 'SVG', 'IFRAME'])
  const INTERACTIVE =
    'a[href],button,input,select,textarea,[contenteditable],[role=button],[role=link],[role=checkbox],[role=tab],[role=menuitem]'
  const quoted = (s: string): string => `"${s.slice(0, 120)}"`
  const valueOf = (el: Element): string => {
    const input = el as HTMLInputElement
    const text = 'value' in input ? String(input.value) : norm(el.textContent)
    const raw = isOwn(el) ? text : shownOf(text, el)
    if (raw === '') return ''
    const masked =
      el.hasAttribute('data-sovrium-sensitive') ||
      (el.getAttribute('type') ?? '').toLowerCase() === 'password'
    return ` = ${masked ? '***' : quoted(raw)}`
  }
  const controlLine = (el: Element, role: string): string => {
    const field = role === 'textbox' || role === 'searchbox' || role === 'spinbutton'
    // A field is named by its label; any other control by its text, which a picture covers.
    const name = field ? shown(nameOf(el)) : shownOf(nameOf(el), el)
    const base = `${role}${name === '' ? '' : ` ${quoted(name)}`}`
    if (el.tagName === 'SELECT') {
      const select = el as HTMLSelectElement
      const options = Array.from(select.options)
        .slice(0, 30)
        .map((o) => shownOf(norm(o.text), o))
      const chosen = select.selectedOptions[0]
      return `${base}${chosen === undefined ? '' : ` = ${quoted(shownOf(norm(chosen.text), chosen))}`} (options: ${options.join(' | ')})`
    }
    if (role === 'checkbox' || role === 'radio' || role === 'switch') {
      return `${base} [${(el as HTMLInputElement).checked ? 'checked' : 'not checked'}]`
    }
    if (role === 'link') return `${base} -> ${shown((el as HTMLAnchorElement).href)}`
    if (field) return `${base}${valueOf(el)}`
    return base
  }
  const rowLine = (el: Element): string =>
    `row: ${Array.from(el.children)
      .filter((cell) => !leftOut(cell))
      .map((cell) => shownOf(readerTextOf(cell), cell))
      .join(' | ')}`
  const lines: string[] = []
  const isFileField = (el: Element): boolean =>
    el.tagName === 'INPUT' && (el.getAttribute('type') ?? '').toLowerCase() === 'file'
  /**
   * Whether the page hides `el` and everything in it: `display: none` (the
   * `hidden` attribute included), `visibility: hidden`, or no box at all, as
   * inside a closed `<details>` (`checkVisibility`). `display: contents`
   * draws no box of its own and is not hidden: its children are.
   */
  const hiddenByPage = (el: Element): boolean => {
    const style = el.ownerDocument.defaultView?.getComputedStyle(el)
    if (style !== undefined && (style.display === 'none' || style.visibility === 'hidden'))
      return true
    if (style?.display === 'contents') return false
    const check = (el as Element & { checkVisibility?: () => boolean }).checkVisibility
    return typeof check === 'function' && !check.call(el)
  }
  /** Whether the page withholds `el` and everything in it from assistive technology. */
  const hiddenFromReaders = (el: Element): boolean =>
    (el.getAttribute('aria-hidden') ?? '').trim().toLowerCase() === 'true' ||
    el.hasAttribute('inert')
  /** Whether `el` and what it holds are left out: hidden by the page, or from assistive technology. */
  const leftOut = (el: Element): boolean =>
    SKIPPED.has(el.tagName.toUpperCase()) || hiddenFromReaders(el) || hiddenByPage(el)
  /**
   * The text `el` gives assistive technology: its drawn text, or, when it holds
   * content withheld from it, the text of what it holds without that content.
   */
  const readerTextOf = (el: Element): string => {
    if (el.querySelector('[aria-hidden],[inert]') === null) {
      return norm((el as HTMLElement).innerText ?? el.textContent)
    }
    const parts: string[] = []
    const walk = (node: Node): void => {
      if (node.nodeType === 3) parts.push(node.nodeValue ?? '')
      if (node.nodeType !== 1 || leftOut(node as Element)) return
      for (const child of Array.from(node.childNodes)) walk(child)
    }
    for (const child of Array.from(el.childNodes)) walk(child)
    return norm(parts.join(' '))
  }
  /**
   * The elements holding a control through an open shadow root: each host
   * whose root holds one, nested components included, and every element
   * around it up to the document. Found once per outline, in one pass.
   */
  const viaShadow = new Set<Element>()
  const markShadowControls = (tree: ParentNode): void => {
    for (const host of Array.from(tree.querySelectorAll('*'))) {
      const root = host.shadowRoot
      if (root === null || root === undefined) continue
      if (root.querySelector(INTERACTIVE) !== null) {
        // An element already marked has every element around it marked too.
        for (let node: Node | null = host; node !== null; node = above(node)) {
          if (node.nodeType !== 1) continue
          if (viaShadow.has(node as Element)) break
          viaShadow.add(node as Element)
        }
      }
      markShadowControls(root)
    }
  }
  /** What `el` draws: the content of its open shadow root, then its own children. */
  const childrenOf = (el: Element): Element[] => [
    ...(el.shadowRoot === null ? [] : Array.from(el.shadowRoot.children)),
    ...Array.from(el.children),
  ]
  /** Whether `el` holds a control, its components' open shadow roots included. */
  const holdsControl = (el: Element): boolean =>
    el.querySelector(INTERACTIVE) !== null || viaShadow.has(el)
  const visit = (el: Element): void => {
    if (isFileField(el)) {
      lines.push(`file field ${quoted(shown(nameOf(el)))}`)
      return
    }
    if (leftOut(el)) return
    const role = roleOf(el)
    // A control is listed by its accessible name, whatever its own box: a link
    // whose only text is a visually-hidden label draws no box of its own.
    if (CONTROLS.has(role) || el.hasAttribute('contenteditable')) {
      lines.push(controlLine(el, role === '' ? 'textbox' : role))
      return
    }
    // An element whose own box is empty (a body whose content is placed out of
    // flow, a wrapper of positioned fields, a panel collapsed to no height) is
    // not described, but what it holds is: assistive technology still reads it.
    if (!isVisible(el)) {
      for (const child of childrenOf(el)) visit(child)
      return
    }
    if (el.tagName === 'INPUT' && (el.getAttribute('type') ?? '').toLowerCase() === 'hidden') return
    if (role === 'heading' || role === 'img') {
      const name = shownOf(nameOf(el), el)
      if (name !== '') lines.push(`${role} ${quoted(name)}`)
      return
    }
    if (el.tagName === 'LABEL' && (el as HTMLLabelElement).control !== null) return
    if (!holdsControl(el)) {
      if (el.tagName === 'TR') {
        lines.push(rowLine(el))
        return
      }
      const text = shownOf(readerTextOf(el), el)
      if (text !== '') lines.push(`${role === 'status' ? 'status' : 'text'}: ${text.slice(0, 500)}`)
      return
    }
    for (const child of childrenOf(el)) visit(child)
  }
  /** The modal dialog open on the page, if any (`:modal`, where the browser knows it). */
  const openModal = (): Element | null => {
    try {
      return document.querySelector('dialog:modal')
    } catch {
      return null
    }
  }
  /** The page's title, address and outline, every one of `secrets` hidden. */
  const outline = (maxChars: number, secrets: string[] = [], own: string[] = []): OutlineRead => {
    sought.secrets = secrets
    sought.own = own
    sought.covered = secrets.length === 0 ? [] : coveredBy(secrets, own)
    lines.length = 0
    viaShadow.clear()
    markShadowControls(document)
    // Content behind an open modal dialog is inert: only the dialog is read.
    const modal = openModal()
    if (modal !== null) visit(modal)
    else if (document.body !== null) visit(document.body)
    const text = lines.join('\n')
    return {
      title: shown(document.title),
      href: shown(location.href),
      body: text.length > maxChars ? `${text.slice(0, maxChars)}\n… (the page goes on)` : text,
    }
  }
  Object.assign(core, {
    outline,
    /** {@link outline} with `secrets` only on the document stamped `expected`; another answers `null`. */
    outlineOn: (
      expected: string,
      secrets: string[],
      maxChars: number,
      own: string[] = []
    ): OutlineRead | null =>
      core['stamped'] === expected ? outline(maxChars, secrets, own) : null,
  })
}
/* eslint-enable sonarjs/cognitive-complexity, max-lines-per-function, complexity, max-statements, sovrium/no-double-assertion, unicorn/consistent-function-scoping, no-restricted-syntax -- end of the page script */

/** The page-side call `method(...args)`, installing every half of the page script first. */
export const outlineCall = (method: 'outline' | 'outlineOn', ...args: readonly unknown[]): string =>
  `(() => { (${String(installPageRuntime)})(${String(pageNames)}); (${String(installPageInputs)})(); (${String(installPageCovers)})(); (${String(installPageOutline)})(${String(hideSecretsIn)}); return window.__sovrium.${method}(${args
    .map((arg) => toScriptLiteral(arg))
    .join(', ')}) })()`
