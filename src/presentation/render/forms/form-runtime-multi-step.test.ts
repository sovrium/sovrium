/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A step's advance carries the query the page was opened with, as a step's
 * fetch does: the server reads the same starting values (`?from=`) the final
 * submission reads, and words a refusal in the page's language.
 */

import { describe, expect, test } from 'bun:test'
import { FORM_RUNTIME_MULTI_STEP_SCRIPT } from './form-runtime-multi-step'
import { FORM_RUNTIME_PENDING_SCRIPT } from './form-runtime-pending'
import { FORM_RUNTIME_REVIEW_SCRIPT } from './form-runtime-review'

/** The runtime's `stepUrl`, run on a page opened at `search`, in `lang`. */
const stepUrlOn = (search: string, lang: string | undefined) => {
  const source = /function stepUrl\(id, action\) \{[\s\S]*?\n {2}\}/.exec(
    FORM_RUNTIME_MULTI_STEP_SCRIPT
  )![0]
  const document = {
    documentElement: {
      getAttribute: (name: string) => (name === 'lang' ? (lang ?? null) : null),
    },
  }
  return new Function('document', 'window', 'formName', `${source}; return stepUrl`)(
    document,
    { location: { search } },
    'stay'
  ) as (id: string, action?: string) => string
}

describe('a step advance', () => {
  test('posts to the step address with the page query and language', () => {
    expect(stepUrlOn('?from=7', 'fr')('house', 'advance')).toBe(
      '/api/forms/stay/steps/house/advance?from=7&lang=fr'
    )
    expect(stepUrlOn('', undefined)('house', 'advance')).toBe('/api/forms/stay/steps/house/advance')
    expect(stepUrlOn('?from=7', undefined)('house')).toBe('/api/forms/stay/steps/house?from=7')
  })

  test('both runtimes advance through that address', () => {
    for (const script of [FORM_RUNTIME_MULTI_STEP_SCRIPT, FORM_RUNTIME_REVIEW_SCRIPT]) {
      expect(script).toContain("fetch(stepUrl(stepId, 'advance')")
      expect(script).not.toContain("'/advance'")
    }
  })
})

// ── The form's own send button, found by its mark ────────────────────────────

/** A control in document order: its tag and attributes. */
interface FakeControl {
  readonly tagName: string
  readonly attributes: Readonly<Record<string, string>>
  readonly type: string
  parentNode?: unknown
  readonly setAttribute: (name: string, value: string) => void
  readonly removeAttribute: (name: string) => void
}

const control = (initial: Readonly<Record<string, string>>): FakeControl => {
  const attributes: Record<string, string> = { ...initial }
  return {
    tagName: 'BUTTON',
    attributes,
    type: initial['type'] ?? 'submit',
    setAttribute: (name, value) => {
      attributes[name] = value
    },
    removeAttribute: (name) => {
      delete attributes[name]
    },
  }
}

/** `tag[attr]` and `tag[attr="value"]` selectors, and comma lists of them: enough for the lookups. */
const matches = (element: FakeControl, selector: string): boolean =>
  selector.split(',').some((part) => {
    const parsed = /^\s*([a-z]*)\[([\w-]+)(?:="([^"]*)")?\]\s*$/.exec(part)
    if (parsed === null) return false
    const [, tag, name, value] = parsed
    if (tag && element.tagName.toLowerCase() !== tag) return false
    const actual = name === 'type' ? element.type : element.attributes[name!]
    return value === undefined ? actual !== undefined : actual === value
  })

/** A form whose first submit-typed control, in document order, is a repeating group's add button. */
const formWithAddFirst = () => {
  const add = control({ type: 'submit', 'data-repeat-add': '' })
  const send = control({ type: 'submit', 'data-form-send': '' })
  const appended: FakeControl[] = []
  const form = {
    querySelector: (selector: string) =>
      [add, send].find((element) => matches(element, selector)) ?? null,
    appendChild: (element: FakeControl) => appended.push(element),
  }
  return { add, send, form, appended }
}

/** A function of a runtime script, by name, run with the given surroundings. */
const runtimeFunction = <T>(
  script: string,
  name: string,
  surroundings: Readonly<Record<string, unknown>>
): T => {
  const source = new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n {2}\\}`).exec(script)![0]
  const names = Object.keys(surroundings)
  return new Function(...names, `${source}; return ${name}`)(...Object.values(surroundings)) as T
}

describe("a form's own send button", () => {
  test('formSendButton finds the marked button, not the repeat add button before it', () => {
    const { send, form } = formWithAddFirst()
    const formSendButton = runtimeFunction<() => FakeControl>(
      FORM_RUNTIME_PENDING_SCRIPT,
      'formSendButton',
      { form }
    )
    expect(formSendButton()).toBe(send)
  })

  test('submitButtonOf falls back to the marked button when the event names no submitter', () => {
    const { send, form } = formWithAddFirst()
    const submitButtonOf = runtimeFunction<(f: unknown, event: unknown) => FakeControl>(
      FORM_RUNTIME_PENDING_SCRIPT,
      'submitButtonOf',
      {}
    )
    expect(submitButtonOf(form, {})).toBe(send)
  })

  test('placeSubmit moves the marked button, and leaves the repeat add button where it stands', () => {
    const { add, send, form, appended } = formWithAddFirst()
    const formSendButton = () => form.querySelector('button[data-form-send]')
    const placeSubmit = runtimeFunction<(stepEl: unknown, isLast: boolean) => void>(
      FORM_RUNTIME_MULTI_STEP_SCRIPT,
      'placeSubmit',
      { form, formSendButton, labelSubmit: () => undefined }
    )
    placeSubmit(null, false)
    expect(appended).toEqual([send])
    expect(send.attributes['hidden']).toBe('')
    expect(add.attributes['hidden']).toBeUndefined()
  })

  test('the review finds its send button by the mark too, and no lookup takes the first submit', () => {
    expect(FORM_RUNTIME_REVIEW_SCRIPT.match(/formSendButton\(\)/g)).toHaveLength(2)
    for (const script of [
      FORM_RUNTIME_PENDING_SCRIPT,
      FORM_RUNTIME_MULTI_STEP_SCRIPT,
      FORM_RUNTIME_REVIEW_SCRIPT,
    ]) {
      expect(script).not.toContain('button[type="submit"]')
    }
  })
})
