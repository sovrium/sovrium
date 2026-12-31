/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { reportRetiredActionOperators } from './retired-operator-validation'

const step = (operator: string, name = 'render') => ({ name, type: 'file', operator, props: {} })

describe('reportRetiredActionOperators', () => {
  test('a current operator passes', () => {
    expect(
      reportRetiredActionOperators({ automations: [{ name: 'a', actions: [step('upload')] }] })
    ).toEqual([])
  })

  test('a removed operator is refused, naming the step and its replacement', () => {
    const [message] = reportRetiredActionOperators({
      automations: [{ name: 'invoices', actions: [step('generatePdf')] }],
    })
    expect(message).toContain('automation "invoices", step "render"')
    expect(message).toContain('operator: generatePdf')
    expect(message).toContain('type: document')
  })

  test('nested loop and branch actions and action templates are walked', () => {
    const messages = reportRetiredActionOperators({
      automations: [
        {
          name: 'exports',
          actions: [
            {
              name: 'each',
              type: 'loop',
              operator: 'forEach',
              props: { actions: [step('generateXlsx', 'sheet')] },
            },
          ],
        },
      ],
      actions: [{ name: 'make-pdf', action: step('generatePdf') }],
    })
    expect(messages).toHaveLength(2)
    expect(messages[0]).toContain('step "sheet"')
    expect(messages[1]).toContain('action template "make-pdf"')
  })
})
