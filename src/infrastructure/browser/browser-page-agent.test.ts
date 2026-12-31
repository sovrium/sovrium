/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  hideTypedSecrets,
  holdsTypedSecret,
  outlinePage,
  writtenHolding,
} from './browser-page-agent'
import { asEngineInput, secretsOfThisDocument } from './browser-page-find'
import {
  attachChromeListeners,
  forgetPageSecrets,
  newPageState,
  withTypedSecret,
} from './browser-page-state'

/**
 * A Chrome page state whose events a test fires by name. Its CDP queue answers
 * only the frame tree, with the origin the browser committed (`committed`);
 * its page answers a stamp per document.
 */
const chromePage = () => {
  const listeners = new Map<string, (event: Event) => void>()
  const browser = { committed: 'https://portal.example.com', document: 1 }
  const send = (method: string) =>
    Promise.resolve(
      (method === 'Page.getFrameTree'
        ? { frameTree: { frame: { id: 'top', securityOrigin: browser.committed } } }
        : undefined) as never
    )
  const view = {
    url: 'https://portal.example.com/payment',
    addEventListener: (name: string, listener: (event: Event) => void) => {
      listeners.set(name, listener)
    },
    evaluate: (expression: string) =>
      Promise.resolve(expression.includes('.stamp(') ? `stamp-${String(browser.document)}` : null),
  }
  const state = newPageState(view as never, send, ['portal.example.com'])
  attachChromeListeners(state, send)
  const fire = (name: string, data: unknown = {}) => {
    listeners.get(name)?.(new MessageEvent(name, { data }))
  }
  return { state, fire, browser }
}

const CARD = '4970 1012 3456 7890'

describe('holdsTypedSecret', () => {
  test('finds a secret typed on the page in what a model wrote, as the outline hides it', async () => {
    const { state } = chromePage()
    state.typedSecrets = withTypedSecret([], CARD)
    for (const written of [
      CARD,
      `Pay with ${CARD} now`,
      '4970101234567890',
      `https://portal.example.com/search?q=${encodeURIComponent(CARD)}`,
      `https://portal.example.com/search?q=${CARD.replaceAll(' ', '+')}`,
    ]) {
      expect(await holdsTypedSecret(state, written)).toBe(true)
    }
  })

  test('answers no for a text that does not hold it, or holds only a part of it', async () => {
    const { state } = chromePage()
    state.typedSecrets = withTypedSecret([], CARD)
    for (const written of ['4970 1012 3456 7801', '7890', 'Card ending 7890', '']) {
      expect(await holdsTypedSecret(state, written)).toBe(false)
    }
  })

  test('compares case aside, and keeps the three-character floor of the outline', async () => {
    const { state } = chromePage()
    state.typedSecrets = withTypedSecret(withTypedSecret([], 'Secret-Key'), '42')
    expect(await holdsTypedSecret(state, 'secret-key')).toBe(true)
    expect(await holdsTypedSecret(state, 'SECRET-KEY')).toBe(true)
    expect(await holdsTypedSecret(state, 'Secret-Key')).toBe(true)
    expect(await holdsTypedSecret(state, 'Secret-Kex')).toBe(false)
    expect(await holdsTypedSecret(state, 'Answer 42')).toBe(false)
  })

  test('finds a secret typed earlier in the run, on another document', async () => {
    const { state, fire } = chromePage()
    state.runSecrets = withTypedSecret([], CARD)
    fire('Runtime.executionContextsCleared')
    expect(await holdsTypedSecret(state, CARD)).toBe(true)
  })

  test("a new document forgets the page's memory", async () => {
    const { state, fire } = chromePage()
    state.typedSecrets = withTypedSecret([], CARD)
    expect(await holdsTypedSecret(state, CARD)).toBe(true)
    fire('Runtime.executionContextsCleared')
    expect(await holdsTypedSecret(state, CARD)).toBe(false)
  })
})

/** Navigate the top frame for `reason`, inside an input of the engine or not, landing on `origin`. */
const navigate = async (
  page: ReturnType<typeof chromePage>,
  reason: string,
  options: { readonly byInput: boolean; readonly origin?: string }
) => {
  const { state, fire, browser } = page
  const go = async () => {
    fire('Page.frameRequestedNavigation', { frameId: 'top', reason })
    state.topOrigin = options.origin ?? 'https://portal.example.com'
    browser.committed = state.topOrigin
    browser.document += 1
    fire('Runtime.executionContextsCleared')
    fire('Runtime.executionContextsCleared')
  }
  await (options.byInput ? asEngineInput(state, go) : go())
}

/** A page the card was typed on, its sign-in exempt from approval. */
const typedPage = () => {
  const page = chromePage()
  page.state.mainFrameId = 'top'
  page.state.topOrigin = 'https://portal.example.com'
  page.state.typedSecrets = withTypedSecret([], CARD)
  page.state.secretsOrigin = 'https://portal.example.com'
  page.state.gate.typed = { secret: 1, plain: 0 }
  return page
}

describe("the memory of a page opened by the engine's own gesture", () => {
  for (const reason of ['anchorClick', 'formSubmissionGet', 'formSubmissionPost']) {
    test(`follows a ${reason} the engine's input caused, for hiding only`, async () => {
      const page = typedPage()
      await navigate(page, reason, { byInput: true })
      expect(await holdsTypedSecret(page.state, CARD)).toBe(true)
      expect(hideTypedSecrets(page.state, `Results for ${CARD}`)).toBe('Results for ***')
      // It exempts no send of the new page, and is no secret typed on it.
      expect(page.state.gate.typed).toEqual({ secret: 0, plain: 0 })
      expect(page.state.typedSecrets).toEqual([])
    })
  }

  test("forgets on a script's navigation, a goto, or a navigation outside an input", async () => {
    for (const [reason, byInput] of [
      ['scriptInitiated', true],
      ['anchorClick', false],
      ['reload', true],
    ] as const) {
      const page = typedPage()
      await navigate(page, reason, { byInput })
      expect(await holdsTypedSecret(page.state, CARD)).toBe(false)
    }
  })

  test('is forgotten when the page it was carried onto is left in turn', async () => {
    const page = typedPage()
    await navigate(page, 'anchorClick', { byInput: true })
    await navigate(page, 'anchorClick', { byInput: true })
    expect(await holdsTypedSecret(page.state, CARD)).toBe(false)
  })

  test('is handed to the page script only on the origin it was typed on', async () => {
    const same = typedPage()
    await navigate(same, 'formSubmissionGet', { byInput: true })
    expect(await secretsOfThisDocument(same.state)).toEqual([CARD])
    const other = typedPage()
    await navigate(other, 'formSubmissionGet', {
      byInput: true,
      origin: 'https://search.example.net',
    })
    expect(await secretsOfThisDocument(other.state)).toEqual([])
    expect(await holdsTypedSecret(other.state, CARD)).toBe(true)
  })

  test('compares the origins the browser committed, never the last one a request asked for', async () => {
    // A request to another origin let through that never became the page (a download, a
    // navigation cut short): the page the secret was typed on is still the one shown.
    const page = typedPage()
    page.state.topOrigin = 'https://files.example.net'
    await navigate(page, 'anchorClick', { byInput: true, origin: 'https://files.example.net' })
    expect(await secretsOfThisDocument(page.state)).toEqual([])
    expect(await holdsTypedSecret(page.state, CARD)).toBe(true)
  })

  test("hides it on another origin's page on the engine's side, a field of the engine's own text shown as typed", async () => {
    const page = typedPage()
    await navigate(page, 'formSubmissionGet', {
      byInput: true,
      origin: 'https://search.example.net',
    })
    const { state } = page
    // The page script is handed nothing there: it answers its outline as the page shows it.
    const body = [
      `searchbox "Search" = "${CARD}"`,
      'textbox "City" = "Lyon"',
      `text: Results for ${CARD}`,
    ].join('\n')
    Object.assign(state.view, {
      evaluate: (expression: string) =>
        Promise.resolve(
          expression.includes('.stamp(')
            ? 'stamp-b'
            : { title: 'Search', href: 'https://search.example.net/?q=x', body }
        ),
    })
    state.ownTexts = ['Lyon']
    state.ownDocument = 'stamp-b'
    expect((await outlinePage(state, 10_000)).split('\n').slice(2)).toEqual([
      'searchbox "Search" = "***"',
      'textbox "City" = "Lyon"',
      'text: Results for ***',
    ])
  })
})

/** A page state remembering what a model wrote, by action number. */
const stateWith = (written: { step: number; written: unknown }[]) => {
  const state = newPageState({ url: 'about:blank' } as never, undefined, [])
  state.written = written
  return state
}

describe('writtenHolding: what the model wrote earlier in the run', () => {
  test('names the actions whose values hold the credential, in any spelling a page reads', () => {
    const state = stateWith([
      { step: 1, written: { target: { label: 'Card number' }, value: '4820 4821 4822' } },
      { step: 2, written: { url: 'https://portal.example.com/search?q=4%208%202%201' } },
      { step: 3, written: { target: { role: 'button', name: 'Next' } } },
      { step: 4, written: { target: { text: '48 21' } } },
    ])
    expect(writtenHolding(state, '4821')).toEqual([1, 2, 4])
  })

  test('names none when nothing written holds it, and never for a value under three characters', () => {
    const state = stateWith([{ step: 1, written: { value: '4810 4811 21' } }])
    expect(writtenHolding(state, '4821')).toEqual([])
    expect(writtenHolding(state, '21')).toEqual([])
  })

  test('is kept whatever page the session is on: leaving a page forgets typed secrets, not this', () => {
    const state = stateWith([{ step: 1, written: { value: '4821' } }])
    forgetPageSecrets(state)
    expect(writtenHolding(state, '4821')).toEqual([1])
  })
})
