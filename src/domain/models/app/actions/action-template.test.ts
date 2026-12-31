/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ActionTemplatesSchema } from './action-template'

const decode = Schema.decodeUnknownSync(ActionTemplatesSchema)

const template = (name: string) => ({
  name,
  action: {
    name: 'pauseBeforeRetry',
    type: 'delay',
    operator: 'wait',
    props: { duration: '30s' },
  },
})

describe('ActionTemplatesSchema', () => {
  test('should accept distinctly named templates', () => {
    // GIVEN: two templates an automation can reach by `$ref`
    // WHEN: the library is decoded
    const decoded = decode([template('cool-off'), template('retry-wait')])

    // THEN: both survive, in order
    expect(decoded.map((entry) => entry.name)).toEqual(['cool-off', 'retry-wait'])
  })

  test('should refuse duplicate template names', () => {
    // GIVEN: two templates claiming one `$ref` name
    // WHEN / THEN: the second would silently shadow the first
    expect(() => decode([template('cool-off'), template('cool-off')])).toThrow(/unique/i)
  })

  test('should refuse the reserved `ref` name and say why', () => {
    // GIVEN: `context.actions.ref()` is a runtime method exposed to code
    // action bodies, so a template of that name collides with it
    // WHEN / THEN: the refusal names the collision rather than failing blankly
    expect(() => decode([template('ref')])).toThrow(/reserved/i)
  })

  test('should refuse a step named loop inside a template that is a loop', () => {
    // GIVEN: a template whose loop body holds a step named `loop`, which would
    // shadow the `{{loop.*}}` root in every automation calling it
    const each = {
      name: 'each-tag',
      action: {
        name: 'eachTag',
        type: 'loop',
        operator: 'each',
        props: {
          items: '{{trigger.data.tags}}',
          actions: [{ name: 'loop', type: 'date', operator: 'now', props: {} }],
        },
      },
    }
    // WHEN / THEN: the library is refused, naming the step
    expect(() => decode([each])).toThrow(/'loop'/)
  })
})
