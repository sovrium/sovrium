/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { publishedNestedSteps, withheldStep } from './run-nested-steps'

const timings = { startedAt: '2026-10-07T08:00:00.000Z', completedAt: '2026-10-07T08:00:01.000Z' }

/** A loop whose first item ran a branch, whose path ran one step. */
const stored = {
  iterations: [
    {
      index: 0,
      steps: [
        {
          name: 'route',
          type: 'path',
          status: 'completed',
          input: { token: '[REDACTED]' },
          output: { matched: ['urgent'] },
          paths: [
            {
              name: 'urgent',
              steps: [
                {
                  name: 'notify',
                  type: 'email',
                  status: 'failed',
                  input: { to: 'ops@example.com' },
                  output: { sent: false },
                  error: 'smtp refused Reachable',
                  logs: [{ level: 'info', message: 'escalating Reachable' }],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
}

describe('publishedNestedSteps', () => {
  test('publishes every depth in the top-level step shape, without the input', () => {
    const published = publishedNestedSteps(stored, timings)
    const route = published.iterations?.[0]?.steps[0]
    const notify = route?.paths?.[0]?.steps[0]
    expect(route).toMatchObject({ name: 'route', type: 'path', status: 'completed', ...timings })
    expect(route).not.toHaveProperty('input')
    expect(notify).toEqual({
      name: 'notify',
      type: 'email',
      status: 'failed',
      ...timings,
      durationMs: null,
      output: { sent: false },
      error: 'smtp refused Reachable',
      logs: [{ level: 'info', message: 'escalating Reachable' }],
    })
  })

  test('adds no key to a step that ran no path and no item', () => {
    expect(publishedNestedSteps(null, timings)).toEqual({})
  })
})

describe('withheldStep', () => {
  test('withholds the values of every nested step, at any depth, keeping names and statuses', () => {
    const step = {
      name: 'each',
      status: 'completed',
      output: { results: [] },
      error: null,
      logs: [{ level: 'info', message: 'item 0' }],
      ...publishedNestedSteps(stored, timings),
    }
    const withheld = withheldStep(step)
    const route = withheld.iterations?.[0]?.steps[0]
    const notify = route?.paths?.[0]?.steps[0]
    expect(withheld).toMatchObject({ name: 'each', status: 'completed', output: null, error: null })
    expect(withheld).not.toHaveProperty('logs')
    expect(route).toMatchObject({ name: 'route', status: 'completed', output: null, error: null })
    expect(notify).toMatchObject({ name: 'notify', status: 'failed', output: null, error: null })
    expect(notify).not.toHaveProperty('logs')
    expect(JSON.stringify(withheld)).not.toContain('Reachable')
  })

  test('leaves a step that ran nothing without paths or iterations', () => {
    const step: { name: string; output: unknown; error: string | null } = {
      name: 'mail',
      output: { id: 1 },
      error: 'x',
    }
    const withheld = withheldStep(step)
    expect(withheld).toEqual({ name: 'mail', output: null, error: null })
  })
})
