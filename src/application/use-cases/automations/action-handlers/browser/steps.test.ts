/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context, Effect } from 'effect'
import { BrowserFailure, type BrowserSession } from '@/application/ports/services/browser-driver'
import { EMPTY_PROGRESS, type BrowserRunScope, type StepsResult } from './run-scope'
import { offListFailure, runSteps } from './steps'
import type { StepRequirements } from '../../run/types'
import type { BrowserStep } from './settings'

const webkit = {
  session: { guard: 'navigation-only' } as BrowserSession,
  allowedHosts: ['portal.example.com'],
}

describe('offListFailure: a step that ends off allowedHosts on the WebKit guard', () => {
  test('reads the host from the address itself, never from its form with secrets hidden', () => {
    // A secret typed as "example" hides part of the host in what the run shows.
    const address = {
      parsed: 'https://portal.example.com/account',
      shown: 'https://portal.***.com/account',
    }
    expect(offListFailure(webkit, address)).toBeUndefined()
  })

  test('fails an address off the list, quoting its hidden form', () => {
    const address = {
      parsed: 'https://elsewhere.example.org/?q=4821',
      shown: 'https://elsewhere.example.org/?q=***',
    }
    expect(offListFailure(webkit, address)).toBe(
      'host_not_allowed: the page went to https://elsewhere.example.org/?q=***, which is not in allowedHosts'
    )
  })

  test('fails an address that could not be established, never the last one known', () => {
    const failure = offListFailure(webkit, {
      parsed: undefined,
      shown: 'https://portal.example.com/account',
    })
    expect(failure).toStartWith('host_not_allowed: ')
    expect(failure).not.toContain('portal.example.com')
  })

  test('asks nothing on the full guard, where every request is decided first', () => {
    const chrome = { ...webkit, session: { guard: 'full' } as BrowserSession }
    for (const parsed of ['https://x.org/', undefined]) {
      expect(offListFailure(chrome, { parsed, shown: 'https://x.org/' })).toBeUndefined()
    }
  })
})

const ORDERS = 'https://portal.example.com/orders'
const missed = new BrowserFailure({
  code: 'step_failed',
  message: 'the button "Accept cookies" was not found within 200 ms',
})
const unknownAddress = Effect.fail(
  new BrowserFailure({ code: 'host_not_allowed', message: 'the address is not known' })
)

/** Play a click then a fill; `ends` is where each step ends, `click` how the click went. */
const play = async (options: {
  readonly guard: BrowserSession['guard']
  readonly ends: Effect.Effect<string, BrowserFailure>
  readonly click?: Effect.Effect<void, BrowserFailure>
  readonly optional?: boolean
}): Promise<{ readonly result: StepsResult; readonly typed: readonly string[] }> => {
  const typed: string[] = []
  const session: Partial<BrowserSession> = {
    guard: options.guard,
    click: () => options.click ?? Effect.void,
    fill: ({ text }) =>
      Effect.sync(() => {
        typed.push(text)
      }),
    endAddress: () => options.ends,
    hideSecrets: (text) => Effect.succeed(text),
    takeDialogs: Effect.succeed([]),
  }
  const steps = [
    {
      do: 'click',
      target: { role: 'button', name: 'Accept cookies' },
      ...(options.optional === true ? { optional: true } : {}),
    },
    { do: 'fill', target: { label: 'Order number' }, value: 'PO-2041' },
  ] as readonly BrowserStep[]
  const scope = {
    session,
    steps,
    stepName: 'order',
    allowedHosts: ['portal.example.com'],
    stepTimeoutMs: 200,
    screenshots: 'failure',
  } as unknown as BrowserRunScope
  const result = await Effect.runPromise(
    runSteps(scope, 0, { ...EMPTY_PROGRESS, url: ORDERS }).pipe(
      // The steps played here reach the session alone, never a service.
      Effect.provideContext(Context.empty() as Context.Context<StepRequirements>)
    )
  )
  return { result, typed }
}

describe('where a step ends', () => {
  test('fails a step whose address cannot be established', async () => {
    const { result, typed } = await play({ guard: 'navigation-only', ends: unknownAddress })
    expect(result).toMatchObject({ kind: 'failed', code: 'host_not_allowed' })
    expect(result.kind === 'failed' ? result.error : '').toMatch(/step 1 .*host_not_allowed/)
    expect(typed).toEqual([])
  })

  test('fails a skipped optional step that ended off the list', async () => {
    const { result, typed } = await play({
      guard: 'navigation-only',
      ends: Effect.succeed('https://elsewhere.example.org/form'),
      click: Effect.fail(missed),
      optional: true,
    })
    expect(result).toMatchObject({ kind: 'failed', code: 'host_not_allowed' })
    expect(result.progress.trace.at(-1)?.status).toBe('failed')
    expect(typed).toEqual([])
  })

  test('skips an optional step that ended on the list, and goes on', async () => {
    const { result, typed } = await play({
      guard: 'navigation-only',
      ends: Effect.succeed(ORDERS),
      click: Effect.fail(missed),
      optional: true,
    })
    expect(result.kind).toBe('done')
    expect(result.progress.trace.map((entry) => entry.status)).toEqual(['skipped', 'ok'])
    expect(typed).toEqual(['PO-2041'])
  })

  test("keeps a step's own failure, and on the full guard the last address known", async () => {
    const failed = await play({
      guard: 'navigation-only',
      ends: unknownAddress,
      click: Effect.fail(missed),
    })
    expect(failed.result).toMatchObject({ kind: 'failed', code: 'step_failed' })
    const chrome = await play({ guard: 'full', ends: unknownAddress })
    expect(chrome.result.kind).toBe('done')
    expect(chrome.result.progress.url).toBe(ORDERS)
  })
})
