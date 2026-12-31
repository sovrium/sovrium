/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { capturePage } from './browser-page-reads'
import { newPageState, type PageState } from './browser-page-state'

const PIXELS = new Uint8Array([137, 80, 78, 71])

/**
 * A page on Chrome, pictured through its CDP queue.
 * `answers` says whether the page answers its scripts; `calls` records each
 * script and picture in order.
 */
/** The page method an expression calls, read from its `window.__sovrium.<method>(` tail. */
const kindOf = (expression: string): string =>
  /window\.__sovrium\.(\w+)\(/.exec(expression)?.[1] ?? expression

/** The stamp the secrets of a test were typed under. */
const THIS_DOCUMENT = 'this-document'

/**
 * `stamp` is the document the page shows: the covers search for the secrets
 * only when it is the one they were typed on, and answer -1 otherwise.
 * `held` answers, in turn, whether the covers still held after each picture
 * (`true` once it runs out).
 */
const pageOf = (
  answers: boolean,
  stamp: string = THIS_DOCUMENT,
  drawn = 1,
  held: readonly boolean[] = []
) => {
  const calls: string[] = []
  const holds = [...held]
  const answerTo = (expression: string, kind: string): unknown => {
    if (kind === 'stamp') return stamp
    if (kind === 'maskOn') return expression.includes(`.maskOn("${stamp}"`) ? drawn : -1
    if (kind === 'coversHoldOn') {
      return expression.includes(`.coversHoldOn("${stamp}"`) && (holds.shift() ?? true)
    }
    if (kind === 'coversHold') return holds.shift() ?? true
    return kind === 'mask' ? drawn : true
  }
  const view = {
    url: 'https://portal.example.com/declare',
    evaluate: (expression: string) => {
      const kind = kindOf(expression)
      calls.push(kind)
      // Bun throws at once while an earlier evaluation is still pending.
      if (!answers) throw new Error('evaluate is already pending')
      return Promise.resolve(answerTo(expression, kind))
    },
    screenshot: () => {
      calls.push('picture')
      return Promise.resolve(PIXELS.buffer)
    },
  }
  const send = async (method: string) =>
    method === 'Page.captureScreenshot'
      ? { data: Buffer.from(await view.screenshot()).toString('base64') }
      : {}
  const state: PageState = newPageState(view as never, send as never, [], 'approve')
  return { state, calls }
}

/** Record every script `state`'s page is sent. */
const recordScripts = (state: PageState): string[] => {
  const expressions: string[] = []
  const evaluate = state.view.evaluate.bind(state.view)
  Object.assign(state.view, {
    evaluate: (expression: string) => {
      expressions.push(expression)
      return evaluate(expression)
    },
  })
  return expressions
}

/** A secret typed on the document stamped {@link THIS_DOCUMENT}. */
const typeSecret = (state: PageState) => {
  state.sensitiveFilled = true
  state.typedSecrets = ['4970 1012 3456 7890']
  state.secretsDocument = THIS_DOCUMENT
}

const holdTopSend = (state: PageState) => {
  state.gate.held = [
    {
      method: 'POST',
      url: 'https://portal.example.com/declare',
      requestId: '1',
      topDocument: true,
    },
  ]
}

describe('a picture of the page', () => {
  test('covers the page, pictures it, then uncovers it', async () => {
    const { state, calls } = pageOf(true)
    state.sensitiveFilled = true
    expect(await capturePage(state, false)).toEqual(PIXELS)
    expect(calls).toEqual(['mask', 'picture', 'coversHold', 'unmask'])
  })

  test('hands the page the secrets typed on it, and keeps nothing the page answers', async () => {
    const { state, calls } = pageOf(true)
    const expressions = recordScripts(state)
    typeSecret(state)
    expect(await capturePage(state, false)).toEqual(PIXELS)
    expect(calls).toEqual(['stamp', 'maskOn', 'picture', 'stamp', 'coversHoldOn', 'unmask'])
    expect(expressions[0]).not.toContain('4970')
    expect(expressions[1]).toContain(`.maskOn("${THIS_DOCUMENT}", [`)
    expect(expressions[1]).toContain('4970 1012 3456 7890')
    expect(expressions[3]).toContain(`.coversHoldOn("${THIS_DOCUMENT}", [`)
    expect(expressions[4]).not.toContain('4970')
  })

  test('forgets the secrets once the page is another document, and covers its marked fields', async () => {
    const { state, calls } = pageOf(true, 'another-document')
    const expressions = recordScripts(state)
    typeSecret(state)
    expect(await capturePage(state, false)).toEqual(PIXELS)
    expect(calls).toEqual(['stamp', 'mask', 'picture', 'coversHold', 'unmask'])
    expect(expressions[1]).toContain('.mask([])')
    expect(expressions[2]).toContain('.coversHold([])')
    expect(expressions.join('\n')).not.toContain('4970')
    expect(state.typedSecrets).toEqual([])
    expect(state.secretsDocument).not.toBe(THIS_DOCUMENT)
  })

  test('hands no secret to another document whose own script answers for the page script', async () => {
    const { state } = pageOf(true, 'another-document')
    const expressions = recordScripts(state)
    const evaluate = state.view.evaluate.bind(state.view)
    // The other document answers every search, whatever stamp it is asked to check.
    Object.assign(state.view, {
      evaluate: (expression: string) =>
        /\.(maskOn|coversHoldOn)\(/.test(expression) ? Promise.resolve(1) : evaluate(expression),
    })
    typeSecret(state)
    expect(await capturePage(state, false)).toEqual(PIXELS)
    expect(expressions.join('\n')).not.toContain('4970')
  })

  test('is discarded when the page changed while it was taken, and taken once more', async () => {
    const { state, calls } = pageOf(true, THIS_DOCUMENT, 1, [false])
    typeSecret(state)
    expect(await capturePage(state, false)).toEqual(PIXELS)
    expect(calls).toEqual([
      'stamp',
      'maskOn',
      'picture',
      'stamp',
      'coversHoldOn',
      'unmask',
      'stamp',
      'maskOn',
      'picture',
      'stamp',
      'coversHoldOn',
      'unmask',
    ])
  })

  test('is refused when the page changed again while it was taken once more', async () => {
    const { state, calls } = pageOf(true, THIS_DOCUMENT, 1, [false, false])
    typeSecret(state)
    await expect(capturePage(state, false)).rejects.toThrow('not pictured')
    expect(calls.filter((call) => call === 'picture')).toHaveLength(2)
    expect(calls.at(-1)).toBe('unmask')
  })

  test('is discarded when the page became another document while it was taken', async () => {
    const { state } = pageOf(true, THIS_DOCUMENT)
    typeSecret(state)
    const evaluate = state.view.evaluate.bind(state.view)
    let pictured = false
    Object.assign(state.view, {
      evaluate: (expression: string) => {
        if (pictured) expression = expression.replaceAll(THIS_DOCUMENT, 'gone')
        return evaluate(expression)
      },
      screenshot: () => {
        pictured = true
        return Promise.resolve(PIXELS.buffer)
      },
    })
    expect(await capturePage(state, false)).toEqual(PIXELS)
    // Taken once more, on the new document, with its marked fields covered and no secret handed to it.
    expect(state.typedSecrets).toEqual([])
  })

  test('is checked once more only when a credential was filled on the page', async () => {
    const { state, calls } = pageOf(true, THIS_DOCUMENT, 0, [false])
    expect(await capturePage(state, false)).toEqual(PIXELS)
    expect(calls).toEqual(['mask', 'picture', 'unmask'])
  })

  test('is refused when a secret was typed and the page does not answer', async () => {
    const { state, calls } = pageOf(false)
    typeSecret(state)
    await expect(capturePage(state, false)).rejects.toThrow('not pictured')
    expect(calls).not.toContain('picture')
  })

  test('is taken when the covers were drawn but nothing needed one', async () => {
    const { state, calls } = pageOf(true, THIS_DOCUMENT, 0)
    typeSecret(state)
    expect(await capturePage(state, false)).toEqual(PIXELS)
    expect(calls).toEqual(['stamp', 'maskOn', 'picture', 'stamp', 'coversHoldOn', 'unmask'])
  })

  test('is refused when a credential was filled and the covers could not be drawn', async () => {
    const { state, calls } = pageOf(false)
    state.sensitiveFilled = true
    await expect(capturePage(state, false)).rejects.toThrow('not pictured')
    expect(calls).not.toContain('picture')
  })

  test('is taken when the covers could not be drawn but nothing was filled from a credential', async () => {
    const { state, calls } = pageOf(false)
    expect(await capturePage(state, false)).toEqual(PIXELS)
    expect(calls).toContain('picture')
  })

  test('is refused, without asking the page, while a submission of a credential page is held', async () => {
    const { state, calls } = pageOf(true)
    state.sensitiveFilled = true
    holdTopSend(state)
    await expect(capturePage(state, false)).rejects.toThrow('not pictured')
    expect(calls).toEqual([])
  })

  test('is taken as drawn, without asking the page, while a submission of a page with no credential is held', async () => {
    const { state, calls } = pageOf(true)
    holdTopSend(state)
    expect(await capturePage(state, false)).toEqual(PIXELS)
    expect(calls).toEqual(['picture'])
  })
})
