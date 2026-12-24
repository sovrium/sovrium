/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { installPageCovers } from './browser-page-covers-runtime'
import { pageNames } from './browser-page-names-runtime'
import { installPagePins } from './browser-page-pins-runtime'
import { installPageRuntime } from './browser-page-runtime'
import { toScriptLiteral } from './browser-script-literal'

/**
 * The input half of the page script ([internal ref] D6): what a step does to the
 * element `window.__sovrium` last resolved — clear and mark a field, choose an
 * option, set a box, attach files through `DataTransfer` — and the stamp that
 * tells one document from the next. The covers a screenshot paints are
 * {@link installPageCovers}, installed only by the calls that draw or check them.
 *
 * Like {@link installPageRuntime}, it is sent to the page as its own source,
 * so it references nothing outside its body; it adds its methods to the object
 * the finding half installed.
 */

/* eslint-disable max-lines-per-function, sovrium/no-double-assertion, unicorn/consistent-function-scoping -- runs in the page, sent as its own source: one self-contained imperative script reading the global the finding half installed */
/** Add the input methods to `window.__sovrium`. Self-contained: sent to the page as its own source. */
export function installPageInputs(): void {
  const core = (window as unknown as Record<string, unknown>)['__sovrium'] as Record<
    string,
    unknown
  >
  if (core['clearTarget'] !== undefined) return
  const target = core['target'] as () => HTMLElement
  const norm = core['norm'] as (s: string | null | undefined) => string
  const fire = (el: Element, type: string): void => {
    el.dispatchEvent(new Event(type, { bubbles: true }))
  }
  Object.assign(core, {
    clearTarget: (sensitive: boolean): string => {
      const el = target() as HTMLInputElement
      // Whatever it held, the field is no longer known to hold the engine's own text.
      el.removeAttribute('data-sovrium-own')
      if (sensitive) el.setAttribute('data-sovrium-sensitive', '1')
      el.focus()
      if ('value' in el && el.value !== '') {
        el.value = ''
        fire(el, 'input')
      }
      return el.tagName
    },
    /**
     * Set a field's value the way picking it does — through the native setter,
     * so a framework watching the property sees it — then tell the page.
     */
    assignValue: (text: string): boolean => {
      const el = target() as HTMLInputElement
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set
      if (setter === undefined) el.value = text
      else setter.call(el, text)
      fire(el, 'input')
      fire(el, 'change')
      return true
    },
    /** Type `text` where the target's document has its focus, as the native typing does. */
    insertText: (text: string): boolean =>
      target().ownerDocument.execCommand('insertText', false, text),
    /**
     * Put `text` in the target, set (`assignValue`) or typed (`insertText`),
     * only on the document stamped `expected`, the one the field was found on.
     * Another answers `null`, and nothing is put anywhere.
     */
    putOn: (expected: string, how: 'assignValue' | 'insertText', text: string): boolean | null =>
      core['stamped'] === expected ? (core[how] as (text: string) => boolean)(text) : null,
    /**
     * What the element last filled holds, read back for the engine to compare
     * with what it typed (it is never handed what was typed): a field answers
     * its value, any other element its drawn text. Only on the document stamped
     * `expected`; another answers `null`.
     */
    filledValueOn: (expected: string): { field: boolean; read: string } | null => {
      if (core['stamped'] !== expected) return null
      const el = target()
      if ('value' in el) return { field: true, read: String((el as HTMLInputElement).value) }
      return { field: false, read: el.innerText }
    },
    /**
     * Mark the field last filled as holding a plain text the engine typed,
     * once the engine checked it kept it. Only on the document stamped
     * `expected`, and never a field marked sensitive; answers whether it did.
     */
    markOwnOn: (expected: string): boolean => {
      const el = target()
      if (core['stamped'] !== expected || el.hasAttribute('data-sovrium-sensitive')) return false
      el.setAttribute('data-sovrium-own', '1')
      return true
    },
    /** Make the focused element the target, looking into same-origin frames and open components. */
    focusAsTarget: (): boolean => {
      const frameDocument = (el: Element): Document | null => {
        try {
          return (el as HTMLIFrameElement).contentDocument
        } catch {
          return null
        }
      }
      const deepest = (el: Element | null): Element | null => {
        if (el === null) return null
        const inShadow = el.shadowRoot?.activeElement ?? null
        if (inShadow !== null) return deepest(inShadow)
        const framed = el.tagName === 'IFRAME' || el.tagName === 'FRAME' ? frameDocument(el) : null
        return framed?.activeElement === null || framed === null
          ? el
          : deepest(framed.activeElement)
      }
      const el = deepest(document.activeElement)
      ;(core['setTarget'] as (el: Element | undefined) => void)(el ?? undefined)
      return el !== null
    },
    /** Whether the target carries the engine's secret mark, and the value it holds (never logged by the engine). */
    secretState: (): { marked: boolean; value: string | null } => {
      const el = target()
      return {
        marked: el.hasAttribute('data-sovrium-sensitive'),
        value: 'value' in el ? String((el as HTMLInputElement).value) : null,
      }
    },
    focusTarget: (): boolean => {
      target().focus()
      return true
    },
    selectOption: (option: string): { ok: boolean; options: string[] } => {
      const el = target() as HTMLSelectElement
      const options = Array.from(el.options ?? [])
      const wanted = norm(option)
      const found =
        options.find((o) => norm(o.text) === wanted) ??
        options.find((o) => norm(o.text).toLowerCase() === wanted.toLowerCase()) ??
        options.find((o) => o.value === option)
      if (found === undefined) return { ok: false, options: options.map((o) => norm(o.text)) }
      el.value = found.value
      fire(el, 'input')
      fire(el, 'change')
      return { ok: true, options: [] }
    },
    isChecked: (): boolean => (target() as HTMLInputElement).checked === true,
    setChecked: (checked: boolean): boolean => {
      const el = target() as HTMLInputElement
      el.checked = checked
      fire(el, 'input')
      fire(el, 'change')
      return el.checked
    },
    attachFiles: (files: { name: string; type: string; data: string }[]): number => {
      const el = target() as HTMLInputElement
      const transfer = new DataTransfer()
      for (const file of files) {
        const binary = atob(file.data)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
        transfer.items.add(new File([bytes], file.name, { type: file.type }))
      }
      el.files = transfer.files
      fire(el, 'input')
      fire(el, 'change')
      return el.files?.length ?? 0
    },
    /**
     * This document's stamp: the first `token` it was given, kept until the
     * document goes. A new document answers the token of this call, so the
     * engine tells it from the one its secrets were typed on.
     */
    stamp: (token: string): string => {
      if (typeof core['stamped'] !== 'string') core['stamped'] = token
      return core['stamped'] as string
    },
  })
}
/* eslint-enable max-lines-per-function, sovrium/no-double-assertion, unicorn/consistent-function-scoping -- end of the page script */

/** The `window.__sovrium` methods {@link pageCall} reaches: a closed list, never a value a run supplies. */
type PageMethod =
  | 'assignValue'
  | 'attachFiles'
  | 'clearPins'
  | 'clearTarget'
  | 'coversHold'
  | 'coversHoldOn'
  | 'filledValueOn'
  | 'focusAsTarget'
  | 'focusTarget'
  | 'href'
  | 'insertText'
  | 'isChecked'
  | 'markOwnOn'
  | 'mask'
  | 'maskOn'
  | 'pin'
  | 'read'
  | 'resolve'
  | 'secretState'
  | 'usePin'
  | 'putOn'
  | 'selectOption'
  | 'setChecked'
  | 'stamp'
  | 'unmask'

/** The methods {@link installPagePins} adds: only their calls carry its source. */
const PIN_METHODS: ReadonlySet<PageMethod> = new Set(['clearPins', 'pin', 'usePin'])

/** The methods {@link installPageCovers} adds: only their calls carry its source. */
const COVER_METHODS: ReadonlySet<PageMethod> = new Set([
  'coversHold',
  'coversHoldOn',
  'mask',
  'maskOn',
  'unmask',
])

/** A page-side call, as two scripts. */
export interface PageCall {
  /** The call alone; answers {@link NOT_INSTALLED} in a document without the page script. */
  readonly alone: string
  /** The call, installing the page script first when the document lacks it. */
  readonly installing: string
}

/** What a document without the page script answers to a call made alone. */
export const NOT_INSTALLED = 'sovrium: not installed'

/** The page-side call `method(...args)`, alone and installing the page script first. */
export const pageCallOf = (method: PageMethod, ...args: readonly unknown[]): PageCall => {
  const call = `window.__sovrium.${method}(${args.map((arg) => toScriptLiteral(arg)).join(', ')})`
  return {
    alone: `window.__sovrium?.${method} === undefined ? ${toScriptLiteral(NOT_INSTALLED)} : ${call}`,
    installing: `(() => { (${String(installPageRuntime)})(${String(pageNames)}); (${String(installPageInputs)})(); ${
      COVER_METHODS.has(method) ? `(${String(installPageCovers)})(); ` : ''
    }${PIN_METHODS.has(method) ? `(${String(installPagePins)})(); ` : ''}return ${call} })()`,
  }
}

/** The page-side call `method(...args)`, installing the page script first when the document lacks it. */
export const pageCall = (method: PageMethod, ...args: readonly unknown[]): string =>
  pageCallOf(method, ...args).installing
