/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fillField } from './browser-page-actions'
import { newPageState, type PageState } from './browser-page-state'
import type { CdpSend } from './browser-cdp'

const FIELD = { count: 1, crossOrigin: 0, point: { x: 10, y: 10, obscured: false }, tag: 'INPUT' }

/** The page method an expression calls, read from its `window.__sovrium.<method>(` tail. */
const methodOf = (expression: string): string =>
  /window\.__sovrium\.(\w+)\(/.exec(expression)?.[1] ?? expression

/**
 * A page with one text field, on Chrome. `refuses` names the page methods that do not
 * answer; `stamp` is the document's stamp, and `stampAfterTyping` the stamp it
 * answers once something was typed (another document, or a page answering in
 * place of the page script). `keeps` is what the field holds after the typing:
 * what was typed unless said otherwise. `expressions` records every script.
 */
const pageWith = (options: {
  readonly refuses?: readonly string[]
  readonly stamp?: string
  readonly stampAfterTyping?: string | null
  readonly stampAfterPrepare?: string | null
  readonly kind?: string
  readonly keeps?: { readonly field: boolean; readonly read: string }
}) => {
  const expressions: string[] = []
  const typed = { text: undefined as string | undefined }
  const stamp = options.stamp ?? 'this-document'
  const stampReads = { count: 0 }
  const answer = (method: string): unknown => {
    if (method === 'stamp') {
      stampReads.count += 1
      if (options.stampAfterPrepare !== undefined && stampReads.count > 1) {
        return options.stampAfterPrepare ?? undefined
      }
      if (typed.text === undefined) return stamp
      return options.stampAfterTyping === undefined
        ? stamp
        : (options.stampAfterTyping ?? undefined)
    }
    if (method === 'filledValueOn') return options.keeps ?? { field: true, read: typed.text ?? '' }
    if (method === 'assignValue') return true
    const resolved = options.kind === undefined ? FIELD : { ...FIELD, type: options.kind }
    return ({ resolve: resolved, clearTarget: 'INPUT' } as Readonly<Record<string, unknown>>)[
      method
    ]
  }
  const view = {
    url: 'https://portal.example.com/sign-in',
    evaluate: (expression: string) => {
      expressions.push(expression)
      const method = methodOf(expression)
      if (options.refuses?.includes(method) === true) throw new Error('the page did not answer')
      return Promise.resolve(answer(method))
    },
    click: () => Promise.resolve(),
    type: (text: string) => {
      typed.text = text
      return Promise.resolve()
    },
  }
  /** Whether anything was typed, or assigned to a picked field, by the time of asking. */
  const reachedPage = () =>
    typed.text !== undefined || expressions.some((e) => methodOf(e) === 'assignValue')
  const send = (() => Promise.resolve({})) as unknown as CdpSend
  const state: PageState = newPageState(view as never, send, ['portal.example.com'])
  const methods = () => expressions.map((expression) => methodOf(expression))
  return { state, expressions, methods, reachedPage }
}

const fill = (
  state: PageState,
  text: string,
  sensitive = true,
  secretParts: readonly string[] = []
) =>
  fillField(state, {
    target: { label: 'Authorization' },
    text,
    sensitive,
    secretParts,
    timeoutMs: 1000,
  })

describe('a credential typed into a field', () => {
  test('is remembered with the document it was typed on', async () => {
    const { state } = pageWith({})
    await fill(state, 'hunter-two')
    expect(state.typedSecrets).toEqual(['hunter-two'])
    expect(state.secretsDocument).toBe('this-document')
    expect(state.sensitiveFilled).toBe(true)
  })

  test('replaces the secrets of another document, once this one says it is new', async () => {
    const { state } = pageWith({ stamp: 'next-document' })
    state.typedSecrets = ['typed-on-the-last-page']
    state.secretsDocument = 'last-document'
    await fill(state, 'hunter-two')
    expect(state.typedSecrets).toEqual(['hunter-two'])
  })

  test('is neither typed nor remembered when its field cannot be marked', async () => {
    const { state, expressions } = pageWith({ refuses: ['clearTarget'] })
    await expect(fill(state, 'hunter-two')).rejects.toThrow('the credential was not typed')
    expect(state.typedSecrets).toEqual([])
    expect(expressions.join('\n')).not.toContain('hunter-two')
  })

  test('is not typed when the page does not say which document it is', async () => {
    const { state, expressions } = pageWith({ refuses: ['stamp'] })
    await expect(fill(state, 'hunter-two')).rejects.toThrow('the credential was not typed')
    expect(state.typedSecrets).toEqual([])
    expect(expressions.join('\n')).not.toContain('hunter-two')
  })

  test('remembers a secret typed inside a longer value alone, and the whole value', async () => {
    const { state } = pageWith({})
    await fill(state, 'Bearer tok_9f3a71c', true, ['tok_9f3a71c'])
    expect(state.typedSecrets).toEqual(['Bearer tok_9f3a71c', 'tok_9f3a71c'])
  })

  test('never remembers a part the typed value does not hold, nor one too short to look for', async () => {
    const { state, expressions } = pageWith({})
    await fill(state, 'Bearer tok_9f3a71c', true, ['never-typed', 'ok', 'tok_9f3a71c'])
    expect(state.typedSecrets).toEqual(['Bearer tok_9f3a71c', 'tok_9f3a71c'])
    expect(expressions.join('\n')).not.toContain('never-typed')
  })

  test('remembers no part when its field cannot be marked', async () => {
    const { state, expressions } = pageWith({ refuses: ['clearTarget'] })
    await expect(fill(state, 'Bearer tok_9f3a71c', true, ['tok_9f3a71c'])).rejects.toThrow(
      'the credential was not typed'
    )
    expect(state.typedSecrets).toEqual([])
    expect(expressions.join('\n')).not.toContain('tok_9f3a71c')
  })

  test('an ordinary value is not remembered', async () => {
    const { state } = pageWith({})
    await fill(state, 'ALICE MARTIN', false)
    expect(state.typedSecrets).toEqual([])
    expect(state.secretsDocument).toBeUndefined()
  })

  test('is not typed when the page changed after its field was marked', async () => {
    for (const kind of [undefined, 'date']) {
      const { state, expressions, reachedPage } = pageWith({
        stampAfterPrepare: 'next-document',
        ...(kind === undefined ? {} : { kind }),
      })
      await expect(fill(state, 'hunter-two')).rejects.toThrow('the credential was not typed')
      expect(reachedPage()).toBe(false)
      expect(expressions.join('\n')).not.toContain('hunter-two')
    }
  })

  test('is not typed when the page stops saying which document it is after the marking', async () => {
    const { state, reachedPage } = pageWith({ stampAfterPrepare: null })
    await expect(fill(state, 'hunter-two')).rejects.toThrow('the credential was not typed')
    expect(reachedPage()).toBe(false)
  })

  test('an ordinary value is typed on whatever page follows the click', async () => {
    const { state, reachedPage } = pageWith({ stampAfterPrepare: 'next-document' })
    await expect(fill(state, 'ALICE MARTIN', false)).resolves.toBeUndefined()
    expect(reachedPage()).toBe(true)
  })
})

describe('the check that a field kept what was typed', () => {
  test('never hands the typed text to the page, secret or not', async () => {
    for (const sensitive of [true, false]) {
      const { state, expressions, methods } = pageWith({})
      await fill(state, 'hunter-two', sensitive)
      expect(methods()).toContain('filledValueOn')
      expect(expressions.join('\n')).not.toContain('hunter-two')
    }
  })

  test('reads the stamp before the typing and again before reading the field back', async () => {
    const { state, methods } = pageWith({})
    await fill(state, 'ALICE MARTIN', false)
    expect(methods()).toEqual([
      'resolve',
      'clearTarget',
      'stamp',
      'stamp',
      'filledValueOn',
      'markOwnOn',
    ])
  })

  test("remembers an ordinary value the field kept as the engine's own, never a credential", async () => {
    const plain = pageWith({})
    await fill(plain.state, 'ALICE MARTIN', false)
    expect(plain.methods()).toContain('markOwnOn')
    const secret = pageWith({})
    await fill(secret.state, 'hunter-two', true)
    expect(secret.methods()).not.toContain('markOwnOn')
    expect(secret.state.ownTexts).toEqual([])
  })

  test('fails the step when the field does not keep the value, never repeating it', async () => {
    const { state } = pageWith({ keeps: { field: true, read: 'hunter-tw' } })
    const failure = await fill(state, 'hunter-two').catch((error: unknown) => error)
    expect(String(failure)).toContain('does not hold the value given')
    expect(String(failure)).not.toContain('hunter-tw')
  })

  test('compares an element that is not a field by its drawn text, whitespace collapsed', async () => {
    const { state } = pageWith({ keeps: { field: false, read: '  ALICE\n  MARTIN ' } })
    await expect(fill(state, 'ALICE MARTIN', false)).resolves.toBeUndefined()
  })

  test('a field compares its value exactly', async () => {
    const { state } = pageWith({ keeps: { field: true, read: ' ALICE MARTIN' } })
    await expect(fill(state, 'ALICE MARTIN', false)).rejects.toThrow(
      'does not hold the value given'
    )
  })

  test('is skipped, and the fill completes, when the stamp changed during the typing', async () => {
    const { state, methods } = pageWith({
      stampAfterTyping: 'page-stamp',
      keeps: { field: true, read: 'something else' },
    })
    await expect(fill(state, 'hunter-two')).resolves.toBeUndefined()
    expect(methods()).not.toContain('filledValueOn')
  })

  test('is skipped when the page answers no stamp after the typing', async () => {
    const { state, methods } = pageWith({
      stampAfterTyping: null,
      keeps: { field: true, read: 'something else' },
    })
    await expect(fill(state, 'ALICE MARTIN', false)).resolves.toBeUndefined()
    expect(methods()).not.toContain('filledValueOn')
  })

  test('is skipped when the page answers the read-back with something else than a reading', async () => {
    const { state } = pageWith({ keeps: true as never })
    await expect(fill(state, 'hunter-two')).resolves.toBeUndefined()
  })
})
