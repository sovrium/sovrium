/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What explore reads off the live page: the raw interactables, the forms with
 * their controls' native signals, and the landmark snapshot taken before and
 * after an action. Every function here runs IN the page (`page.evaluate`), so
 * it is self-contained: no closure over module values.
 *
 * Opened overlays are looked for in both spellings — `[role="dialog"]` (the
 * ⌘K palette, sheets) AND a native `dialog[open]` (the mobile sidebar drawer).
 */

import type { RawInteractable } from './census'
import type { Landmarks } from './dom-diff'
import type { FieldSignal } from './value-picker'
import type { Page } from '@playwright/test'

export interface RawForm {
  readonly key: string
  readonly selector: string
  readonly endpoint?: string
  readonly method?: string
  /** The first VISIBLE, ENABLED submit control; absent when the form has none. */
  readonly submit?: string
  /**
   * No usable submit: the form saves on change (the console's language and
   * alert switches carry a hidden, disabled `<input type="submit">` only so
   * Enter cannot submit them). Its run observes the FILL, and presses nothing.
   */
  readonly autosave?: true
  readonly fields: readonly (FieldSignal & { readonly selector: string })[]
}

/** A control as the page reports it, before the census decides whether it can be used. */
interface ControlFacts {
  readonly selector: string
  /** Laid out with a non-empty box, not `hidden`, not `visibility: hidden`. */
  readonly visible: boolean
  /** `:disabled` or `aria-disabled="true"`. */
  readonly disabled: boolean
}

/** The page's facts about one form; {@link shapeForm} turns them into a {@link RawForm}. */
export interface FormFacts {
  readonly key: string
  readonly selector: string
  readonly endpoint?: string
  readonly method?: string
  readonly submits: readonly ControlFacts[]
  readonly fields: readonly (FieldSignal & ControlFacts)[]
}

/** Input types that are buttons, never values to fill. */
const BUTTON_TYPES = new Set(['submit', 'button', 'reset', 'image'])

/**
 * Decide what explore may use in a form: the first submit a person could
 * press, and the fields a person could fill. A hidden or disabled control is
 * neither — clicking one waits out the whole action timeout. Pure.
 */
export const shapeForm = (facts: FormFacts): RawForm => {
  const submit = facts.submits.find((c) => c.visible && !c.disabled)
  const fields = facts.fields
    .filter((f) => f.visible && !f.disabled && !BUTTON_TYPES.has(f.type ?? ''))
    .map(({ visible: _v, disabled: _d, ...field }) => field)
  return {
    key: facts.key,
    selector: facts.selector,
    ...(facts.endpoint === undefined ? {} : { endpoint: facts.endpoint }),
    ...(facts.method === undefined ? {} : { method: facts.method }),
    ...(submit === undefined ? {} : { submit: submit.selector }),
    ...(submit === undefined && facts.submits.length > 0 ? { autosave: true as const } : {}),
    fields,
  }
}

/** Interactables in DOM order; `scope` restricts the read to one overlay. */
export const readInteractables = (
  page: Page,
  scope?: string
): Promise<readonly RawInteractable[]> =>
  page.evaluate((scopeSelector) => {
    const pathOf = (el: Element): string => {
      if (el.id !== '' && document.querySelectorAll(`#${CSS.escape(el.id)}`).length === 1)
        return `#${CSS.escape(el.id)}`
      const parts: string[] = []
      let node: Element | null = el
      while (node !== null && node !== document.body) {
        const parent: Element | null = node.parentElement
        const tag = node.tagName.toLowerCase()
        const same =
          parent === null ? [] : [...parent.children].filter((c) => c.tagName === node?.tagName)
        parts.unshift(
          same.length > 1 ? `${tag}:nth-of-type(${String(same.indexOf(node) + 1)})` : tag
        )
        node = parent
      }
      return `body > ${parts.join(' > ')}`
    }
    // eslint-disable-next-line unicorn/consistent-function-scoping -- runs inside page.evaluate, which serialises the function: it cannot reach module scope
    const visible = (el: Element): boolean => {
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'
    }
    const nameOf = (el: Element): string => {
      const label = el.getAttribute('aria-label')
      if (label) return label
      const by = el.getAttribute('aria-labelledby')
      if (by)
        return by
          .split(' ')
          .map((id) => document.getElementById(id)?.textContent ?? '')
          .join(' ')
          .trim()
      const text = (el as HTMLElement).innerText?.trim() ?? ''
      return (text || el.getAttribute('title') || (el as HTMLInputElement).value || '').slice(0, 80)
    }
    const root = scopeSelector === undefined ? document.body : document.querySelector(scopeSelector)
    if (root === null) return []
    const selector =
      'a[href], button, summary, [role="button"], [role="menuitem"], [role="tab"], [role="switch"], [role="checkbox"], [role="option"], [role="link"]'
    return [...root.querySelectorAll(selector)]
      .filter(visible)
      .filter((el) => !(el.closest('form') !== null && el.getAttribute('type') === 'submit'))
      .filter((el) => !(el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true'))
      .map((el) => {
        const tag = el.tagName.toLowerCase()
        const role = el.getAttribute('role') ?? (tag === 'a' ? 'link' : 'button')
        const row = el.closest('tbody tr')
        const rowIndex =
          row === null ? undefined : [...(row.parentElement?.children ?? [])].indexOf(row)
        const chrome =
          el.closest(
            '[data-testid="admin-sidebar"], header, [data-testid="chrome-end"], [data-command-palette-trigger]'
          ) !== null
        return {
          role,
          name: nameOf(el),
          tag,
          ...(el.getAttribute('data-testid') === null
            ? {}
            : { testId: el.getAttribute('data-testid') as string }),
          ...(el.getAttribute('data-action-type') === null
            ? {}
            : { actionType: el.getAttribute('data-action-type') as string }),
          ...(el.id === '' ? {} : { id: el.id }),
          ...(el.getAttribute('href') === null ? {} : { href: el.getAttribute('href') as string }),
          ...(el.getAttribute('name') === null
            ? {}
            : { inputName: el.getAttribute('name') as string }),
          ...(el.getAttribute('data-variant') === null
            ? {}
            : { variant: el.getAttribute('data-variant') as string }),
          chrome,
          ...(rowIndex === undefined ? {} : { row: rowIndex }),
          selector: pathOf(el),
        }
      })
  }, scope)

/** The visible forms, each with its endpoint and its controls' native signals. */
export const readForms = async (page: Page, scope?: string): Promise<readonly RawForm[]> =>
  (await readFormFacts(page, scope)).map(shapeForm)

/** The page's facts about its visible forms; usable or not is {@link shapeForm}'s call. */
const readFormFacts = (page: Page, scope?: string): Promise<readonly FormFacts[]> =>
  page.evaluate((scopeSelector) => {
    const pathOf = (el: Element): string => {
      if (el.id !== '') return `#${CSS.escape(el.id)}`
      const parts: string[] = []
      let node: Element | null = el
      while (node !== null && node !== document.body) {
        const parent: Element | null = node.parentElement
        const same =
          parent === null ? [] : [...parent.children].filter((c) => c.tagName === node?.tagName)
        const tag = node.tagName.toLowerCase()
        parts.unshift(
          same.length > 1 ? `${tag}:nth-of-type(${String(same.indexOf(node) + 1)})` : tag
        )
        node = parent
      }
      return `body > ${parts.join(' > ')}`
    }
    const factsOf = (el: Element) => {
      const r = el.getBoundingClientRect()
      return {
        selector: pathOf(el),
        visible:
          r.width > 0 &&
          r.height > 0 &&
          !el.hasAttribute('hidden') &&
          getComputedStyle(el).visibility !== 'hidden',
        disabled: el.matches(':disabled') || el.getAttribute('aria-disabled') === 'true',
      }
    }
    const root = scopeSelector === undefined ? document : document.querySelector(scopeSelector)
    if (root === null) return []
    return [...root.querySelectorAll('form')]
      .filter((f) => f.getBoundingClientRect().height > 0)
      .map((form, i) => {
        let endpoint: string | undefined
        let method: string | undefined
        try {
          const config = JSON.parse(form.getAttribute('data-endpoint-config') ?? '{}') as {
            url?: string
            method?: string
          }
          ;({ url: endpoint, method } = config)
        } catch {
          // No config: a native form.
        }
        endpoint ??= form.getAttribute('action') ?? undefined
        method ??= form.getAttribute('method') ?? undefined
        const submits = [...form.querySelectorAll('[type="submit"]')].map(factsOf)
        const fields = [...form.querySelectorAll('input, select, textarea')]
          .filter((el) => el.getAttribute('type') !== 'hidden')
          .map((el) => {
            const tag = el.tagName.toLowerCase() as 'input' | 'select' | 'textarea'
            const attr = (n: string): string | undefined => el.getAttribute(n) ?? undefined
            const maxlength = attr('maxlength')
            return {
              tag,
              ...(attr('type') === undefined ? {} : { type: attr('type') }),
              ...(attr('inputmode') === undefined ? {} : { inputmode: attr('inputmode') }),
              ...(attr('name') === undefined ? {} : { name: attr('name') }),
              required: el.hasAttribute('required'),
              ...(attr('min') === undefined ? {} : { min: attr('min') }),
              ...(attr('max') === undefined ? {} : { max: attr('max') }),
              ...(attr('step') === undefined ? {} : { step: attr('step') }),
              ...(maxlength === undefined ? {} : { maxlength: Number(maxlength) }),
              ...(attr('pattern') === undefined ? {} : { pattern: attr('pattern') }),
              ...(attr('accept') === undefined ? {} : { accept: attr('accept') }),
              ...(tag === 'select'
                ? { options: [...(el as HTMLSelectElement).options].map((o) => o.value) }
                : {}),
              ...factsOf(el),
            }
          })
        return {
          key:
            form.getAttribute('aria-label') ??
            form.getAttribute('name') ??
            form.id ??
            `form ${String(i + 1)}`,
          selector: pathOf(form),
          ...(endpoint === undefined ? {} : { endpoint }),
          ...(method === undefined ? {} : { method }),
          submits,
          fields,
        }
      })
  }, scope) as Promise<readonly FormFacts[]>

/** The landmark snapshot (`dom-diff.ts`). */
export const readLandmarks = (page: Page): Promise<Landmarks> =>
  page.evaluate(() => {
    // eslint-disable-next-line unicorn/consistent-function-scoping -- runs inside page.evaluate, which serialises the function: it cannot reach module scope
    const visible = (el: Element): boolean => el.getBoundingClientRect().height > 0
    // eslint-disable-next-line unicorn/consistent-function-scoping -- runs inside page.evaluate, which serialises the function: it cannot reach module scope
    const label = (el: Element): string =>
      (el.getAttribute('aria-label') ?? el.querySelector('h1, h2, h3')?.textContent ?? '')
        .trim()
        .slice(0, 80)
    const active = document.activeElement
    return {
      url: location.href,
      dialogs: [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open]')]
        .filter(visible)
        .map(label),
      menus: [...document.querySelectorAll('[role="menu"], [role="listbox"]')].filter(visible)
        .length,
      alerts: [...document.querySelectorAll('[role="alert"]')]
        .filter(visible)
        .map((el) => (el.textContent ?? '').trim().slice(0, 160)),
      toasts: [...document.querySelectorAll('[data-toast]')].map((el) => ({
        text: (el.querySelector('[data-toast-message]')?.textContent ?? el.textContent ?? '')
          .trim()
          .slice(0, 160),
        variant: el.getAttribute('data-variant') ?? '',
      })),
      rows: document.querySelectorAll('tbody tr').length,
      forms: document.querySelectorAll('form').length,
      invalidFields: [...document.querySelectorAll('[aria-invalid="true"]')].map(
        (el) => el.getAttribute('name') ?? el.id ?? el.tagName.toLowerCase()
      ),
      expanded: document.querySelectorAll('[aria-expanded="true"]').length,
      open: document.querySelectorAll('details[open]').length,
      hidden: document.querySelectorAll('[hidden]').length,
      nodes: document.body.querySelectorAll('*').length,
      activeElement:
        active === null || active === document.body
          ? 'body'
          : `${active.tagName.toLowerCase()}${active.getAttribute('aria-label') === null ? '' : `[${active.getAttribute('aria-label') ?? ''}]`}`,
    }
  })

/** The selector of the newest open overlay, for a one-level-deep census inside it. */
export const newestOverlaySelector = (page: Page): Promise<string | undefined> =>
  page.evaluate(() => {
    const open = [
      ...document.querySelectorAll(
        '[role="dialog"], [role="alertdialog"], dialog[open], [data-slot="sheet-content"], [role="menu"]'
      ),
    ].filter((el) => el.getBoundingClientRect().height > 0)
    const last = open.at(-1)
    if (last === undefined) return undefined
    last.setAttribute('data-explore-overlay', 'true')
    return '[data-explore-overlay="true"]'
  })
