/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { recordedViewOf } from './recorded-view'
import { createCalledWriteOnlyValues } from './write-only-values'
import type { RunAccumulator, StepContext } from './types'
import type { App } from '@/domain/models/app'

const HANDED = 'cs_live_handed_by_the_asking_run'

/** A run started in process, handed one value by the run that asked for it. */
const ctxHanded = (handed: readonly string[] | undefined) =>
  ({
    app: { name: 'fleet' } as unknown as App,
    triggerData: { body: { secret: HANDED } },
    variableEnv: {},
    envLookup: {},
    automation: {
      name: 'install-node',
      id: 'a1',
      writeOnly: {
        blind: false,
        called: createCalledWriteOnlyValues(),
        ...(handed === undefined ? {} : { handed }),
      },
    },
  }) as unknown as StepContext

const EMPTY = { steps: [], actions: {} } as unknown as RunAccumulator

describe('recordedViewOf', () => {
  test('renders the record of a run that was handed a value from a context where it is ***', () => {
    const view = recordedViewOf(EMPTY, ctxHanded([HANDED]))
    const context = { trigger: { data: { secret: HANDED, node: 'node-eu-3' } } }
    expect(view(context, {})).toEqual({
      trigger: { data: { secret: '***', node: 'node-eu-3' } },
      $env: {},
    })
  })

  test('renders from the real context when the run was handed nothing and masks nothing', () => {
    const view = recordedViewOf(EMPTY, ctxHanded(undefined))
    expect(view({ trigger: { data: { secret: HANDED } } }, {})).toBeUndefined()
  })
})
