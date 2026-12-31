/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  outputPathsNamedIn,
  outputValuesAt,
} from '@/domain/models/app/pages/answer-reference-service'
import { substituteResponse } from './fetch-action-substitution'

/**
 * The server answers a press the values its page names, and the page writes
 * them: both read one spelling, so what the page writes from the values it is
 * answered is what it would write from the whole output.
 */
describe('substituteResponse on the answer of a press', () => {
  const run = { success: true, id: 'run-1', status: 'completed' }
  const output = {
    url: 'https://pay.example.com/s/1',
    estimate: { reference: 'E-2041', lines: [{ label: 'Spring' }, { label: 'Dial' }] },
    paid: false,
    total: 412.5,
    note: null,
    at: new Date('2026-03-02T09:00:00.000Z'),
  }
  const whole: unknown = JSON.parse(JSON.stringify({ ...run, output }))

  test.each([
    ['$response.output.url', 'https://pay.example.com/s/1'],
    ['/estimate?reference=$response.output.estimate.reference', '/estimate?reference=E-2041'],
    [
      'Run $response.id is $response.status: $response.output.total.',
      'Run run-1 is completed: 412.5.',
    ],
    [
      '$response.output.estimate.lines.1.label of $response.output.estimate.lines.length',
      'Dial of 2',
    ],
    ['paid=$response.output.paid at $response.output.at', 'paid=false at 2026-03-02T09:00:00.000Z'],
    ['[$response.output.estimate][$response.output.note][$response.output]', '[][][]'],
    ['$response.output.estimate.reference|none', 'E-2041|none'],
  ])('writes %p alike', (template, written) => {
    const named = outputValuesAt(output, outputPathsNamedIn(template, undefined))
    const answered: unknown = JSON.parse(JSON.stringify({ ...run, output: named }))
    expect(substituteResponse(template, whole)).toBe(written)
    expect(substituteResponse(template, answered)).toBe(written)
  })
})
