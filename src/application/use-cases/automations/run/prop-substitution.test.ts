/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { renderDocumentTemplate } from '@/infrastructure/templates/document-template-engine'
import {
  isTemplateHelper,
  renderTemplate,
  renderTemplateFor,
} from '@/infrastructure/templates/template-engine'
import { referenceAuthoredProps, withStepDates } from './prop-substitution'
import { renderActionProps } from './render-action-props'
import type { StepContext } from './types'
import type { TemplateRenderer } from '@/application/ports/services/template-engine'

const templates: TemplateRenderer = {
  render: renderTemplate,
  renderFor: renderTemplateFor,
  renderDocument: renderDocumentTemplate,
  isHelper: isTemplateHelper,
}

/** The value a `list` step compares, once a run whose trigger brought `day` has filled it in. */
const compared = (value: string, day: string): unknown => {
  const ctx = {
    app: {
      name: 'calls',
      tables: [{ id: 1, name: 'calls', fields: [{ name: 'due', type: 'date' }] }],
    },
    processEnv: { SOVRIUM_NOW: '2026-12-27T09:00:00.000Z' },
    envLookup: () => undefined,
  } as unknown as StepContext
  const filter = { conditions: [{ field: 'due', operator: 'equals', value }] }
  const step = { name: 'due', type: 'record', operator: 'list', props: { table: 'calls', filter } }
  const { props } = renderActionProps({
    ...{ type: 'record', operator: 'list', templates },
    authored: referenceAuthoredProps(withStepDates(step, ctx)['props'], ctx),
    context: { trigger: { data: { day } } },
  })
  return (props['filter'] as typeof filter).conditions[0]?.value
}

describe('withStepDates', () => {
  test('reads a date the step is written with, never one a run brings in', () => {
    expect(compared('$today', 'x')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(compared('{{trigger.data.day}}', '$today')).toBe('$today')
  })

  test('leaves a value that only starts like a date as text', () => {
    expect(compared('$today+1m', 'x')).toBe('$today+1m')
  })
})
