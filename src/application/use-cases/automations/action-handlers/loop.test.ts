/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { renderDocumentTemplate } from '@/infrastructure/templates/document-template-engine'
import {
  isTemplateHelper,
  renderTemplate,
  renderTemplateFor,
} from '@/infrastructure/templates/template-engine'
import { expandRefActions } from '../expand-action-refs'
import { handleLoopEach } from './loop'
import type { ActionHandler, ActionOutcome, ActionRunContext } from './shared'
import type { App } from '@/domain/models/app'

const app = {
  name: 'badge-desk',
  env: [{ key: 'PRINTER_TOKEN', default: 'prn-live-4c81e7' }],
} as unknown as App

/** A loop over two badges, going past a failed item, whose every item's step ends as `outcome`. */
const loopOver = (outcome: ActionOutcome): Promise<ActionOutcome> => {
  const props = {
    items: ['B-2077', 'B-4040'],
    actions: [{ name: 'pair', type: 'code', operator: 'runTypescript', props: {} }],
    continueOnItemError: true,
  }
  const runContext = {
    authoredProps: props,
    previousSteps: {},
    triggerData: {},
    envLookup: {},
    env: {},
    runNestedStep: () =>
      Promise.resolve({ outcome, step: { name: 'pair', status: 'failure', startedAt: '' } }),
  } as unknown as ActionRunContext
  // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- the nested step is a stub that needs no service, so the loop runs with none
  const program = handleLoopEach(
    { name: 'each-badge', type: 'loop', operator: 'each', props },
    app,
    { name: 'pair-printers', id: 'a-1' } as Parameters<ActionHandler>[2],
    runContext
  ) as Effect.Effect<ActionOutcome>
  return Effect.runPromise(program)
}

describe('a loop that goes past a failed item', () => {
  test('masks a configured secret the item’s error quotes in its results', async () => {
    const outcome = await loopOver({
      status: 'failure',
      error: 'Badge printer refused token prn-live-4c81e7',
    })
    const refused = { error: 'Badge printer refused token ***' }
    expect(outcome.status).toBe('success')
    expect(outcome.output).toMatchObject({ results: [refused, refused], failed: 2 })
  })

  test('keeps a failed database statement in its results, and none of its values', async () => {
    const statement = 'Failed query: insert into "badges" ("holder") values ($1)\nparams: '
    const outcome = await loopOver({ status: 'failure', error: `${statement}Noé Lambert` })
    const failed = { error: `${statement}[redacted]` }
    expect(outcome.output).toMatchObject({ results: [failed, failed], failed: 2 })
  })
})

describe('the source of a code step in a loop', () => {
  test('reaches the compiler with the braces of its comments as written', async () => {
    const item = "Oak\nthrow new Error('ran')"
    const code = '// was {{loop.item}} and {{trigger.data.wood}}\nreturn context.inputData.wood'
    const step = {
      name: 'label',
      type: 'code',
      operator: 'runTypescript',
      props: { code, inputData: { wood: '{{loop.item}}' } },
    }
    const props = { items: [item], actions: [step] }
    const [loop] = expandRefActions(
      [{ name: 'each-wood', type: 'loop', operator: 'each', props }],
      []
    ) as readonly [Parameters<ActionHandler>[0]]
    const handed: unknown[] = []
    const runContext = {
      authoredProps: loop.props,
      previousSteps: {},
      triggerData: { wood: item },
      envLookup: {},
      env: {},
      templates: {
        render: renderTemplate,
        renderFor: renderTemplateFor,
        renderDocument: renderDocumentTemplate,
        isHelper: isTemplateHelper,
      },
      runNestedStep: (nested: { readonly props: unknown }) => {
        handed.push(nested.props)
        return Promise.resolve({
          outcome: { status: 'success', output: {} },
          step: { name: 'label', status: 'success', startedAt: '' },
        })
      },
    } as unknown as ActionRunContext
    // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- the nested step is a stub that needs no service, so the loop runs with none
    const program = handleLoopEach(
      loop,
      app,
      { name: 'label-woods', id: 'a-1' } as Parameters<ActionHandler>[2],
      runContext
    ) as Effect.Effect<ActionOutcome>
    expect((await Effect.runPromise(program)).status).toBe('success')
    expect(handed).toEqual([{ code, inputData: { wood: item } }])
  })
})
