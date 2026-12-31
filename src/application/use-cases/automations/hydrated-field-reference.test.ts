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
import { resolveCodeInputData } from './action-handlers/code-input-resolution'
import { hydratedFieldIdOf, withHydratedId } from './hydrated-field-reference'
import { resolveRunContextValue } from './resolve-trigger-data'
import type { TemplateRenderer } from '@/application/ports/services/template-engine'

/** The production engine: these tests pin the resolvers' contract with it. */
const templates: TemplateRenderer = {
  render: renderTemplate,
  renderFor: renderTemplateFor,
  renderDocument: renderDocumentTemplate,
  isHelper: isTemplateHelper,
}

const contact = withHydratedId({ id: '7', first_name: 'Camille' }, '7')
const context = { trigger: { data: { record: { id: '3', contact, label: 'Camille x Growth' } } } }

describe('withHydratedId', () => {
  test('renders as the id and keeps its columns readable and serialisable', () => {
    expect(String(contact)).toBe('7')
    expect(contact['first_name']).toBe('Camille')
    expect(JSON.parse(JSON.stringify(contact))).toEqual({ id: '7', first_name: 'Camille' })
    expect(Object.keys(contact)).toEqual(['id', 'first_name'])
  })
})

describe('hydratedFieldIdOf', () => {
  test('answers the id of a hydrated field only', () => {
    expect(hydratedFieldIdOf(contact)).toBe('7')
    expect(hydratedFieldIdOf({ id: '7' })).toBeUndefined()
    expect(hydratedFieldIdOf({ ...contact })).toBeUndefined()
    expect(hydratedFieldIdOf('7')).toBeUndefined()
    expect(hydratedFieldIdOf(null)).toBeUndefined()
  })
})

describe('a whole reference to a hydrated field', () => {
  test('is its id in a code step inputData, while a dotted read reaches the column', () => {
    expect(
      resolveCodeInputData(
        {
          contact: '{{trigger.data.record.contact}}',
          firstName: '{{trigger.data.record.contact.first_name}}',
        },
        context,
        templates
      )
    ).toEqual({ contact: '7', firstName: 'Camille' })
  })

  test('is its id in the props of a nested step, while a whole record stays an object', () => {
    expect(resolveRunContextValue('{{trigger.data.record.contact}}', context, templates)).toBe('7')
    expect(
      resolveRunContextValue('{{trigger.data.record.contact.first_name}}', context, templates)
    ).toBe('Camille')
    expect(resolveRunContextValue('{{trigger.data.record}}', context, templates)).toBe(
      context.trigger.data.record
    )
  })
})
