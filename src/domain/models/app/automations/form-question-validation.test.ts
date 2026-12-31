/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateFormQuestionCalls } from './form-question-validation'

const mail = (body: string) => ({
  name: 'mail',
  type: 'email',
  operator: 'send',
  props: { to: 'a@b.c', subject: 'Hi', body },
})

describe('validateFormQuestionCalls', () => {
  test('accepts a form named in an email body', () => {
    expect(
      validateFormQuestionCalls({
        automations: [{ name: 'a', actions: [mail('<p>Hi</p>{{{formQuestion "nps-survey"}}}')] }],
      })
    ).toBe(true)
  })

  test('refuses a name taken from the run data', () => {
    expect(
      validateFormQuestionCalls({
        automations: [{ name: 'a', actions: [mail('{{{formQuestion trigger.data.form}}}')] }],
      })
    ).toMatch(/formQuestion takes the form's name written/)
  })

  test('refuses the helper in a document step, nested ones included', () => {
    expect(
      validateFormQuestionCalls({
        automations: [
          {
            name: 'a',
            actions: [
              {
                name: 'each',
                type: 'loop',
                props: {},
                actions: [
                  {
                    name: 'pdf',
                    type: 'document',
                    operator: 'pdf',
                    props: { template: { inline: '{{{formQuestion "nps-survey"}}}' } },
                  },
                ],
              },
            ],
          },
        ],
      })
    ).toMatch(/pdf[\s\S]*email only/)
  })
})
