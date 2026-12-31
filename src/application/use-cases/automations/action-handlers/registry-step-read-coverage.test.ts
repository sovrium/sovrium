/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Registry ↔ step-read classification coverage.
 *
 * Who may see a run's step outputs is judged by what each step READ
 * (`classifyStepRead`). An action the classifier has never heard of fails
 * closed — its output is withheld from everyone but an admin — which is safe
 * but silent: a new action would quietly hide every later step of every run
 * from its approvers. So every action the engine can dispatch must be
 * classified on purpose, never by the fallback.
 */

import { describe, expect, test } from 'bun:test'
import { classifyStepRead } from '@/domain/models/app/automations/step-read-service'
import { defaultActionHandlers } from './registry'
import type { App } from '@/domain/models/app'

const FALLBACK = /^is an action \(.*\) no reach is known for$/

describe('every dispatchable action has a deliberate step-read classification', () => {
  test.each([...defaultActionHandlers.keys()])('%s', (key) => {
    const [type, operator] = key.split('/')
    const read = classifyStepRead({ name: 'coverage' } as unknown as App, {
      type,
      operator,
      props: {},
    })
    expect(read.kind === 'unknown' ? read.reason : read.kind).not.toMatch(FALLBACK)
  })
})
