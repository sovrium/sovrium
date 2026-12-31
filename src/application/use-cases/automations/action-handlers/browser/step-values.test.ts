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
import { envValuesOf, fillValue, type StepValueScope } from './step-values'
import type { ActionRunContext } from '../shared'
import type { TemplateRenderer } from '@/application/ports/services/template-engine'

const templates: TemplateRenderer = {
  render: renderTemplate,
  renderFor: renderTemplateFor,
  renderDocument: renderDocumentTemplate,
  isHelper: isTemplateHelper,
}

const scopeOf = (extra: Partial<ActionRunContext>): StepValueScope => ({
  stepName: 'portal',
  extracted: {},
  runContext: {
    previousSteps: {},
    triggerData: { who: 'Ada' },
    rawAction: {},
    envLookup: { PORTAL_PASSWORD: 'Correct-Horse-9' },
    templates,
    ...extra,
  } as unknown as ActionRunContext,
})

/**
 * A browser value (a `browser/run` step value, a `browser/agent` credential)
 * is filled in when it is reached. Inside a path or a loop the action's props
 * are otherwise final; the values it fills itself are still filled.
 */
describe('fillValue', () => {
  test('at the top level, a value reads the trigger and the environment', () => {
    const scope = scopeOf({})
    expect(fillValue(scope, '{{trigger.data.who}}')).toBe('Ada')
    expect(fillValue(scope, '$env.PORTAL_PASSWORD')).toBe('Correct-Horse-9')
  })

  test('inside a path or a loop, a value it fills itself is filled as at the top level', () => {
    const scope = scopeOf({ propsFinal: true, handlerFills: true })
    expect(fillValue(scope, '{{trigger.data.who}}')).toBe('Ada')
    expect(fillValue(scope, '$env.PORTAL_PASSWORD')).toBe('Correct-Horse-9')
  })

  test('props a caller handed over as data stay text', () => {
    const scope = scopeOf({ propsFinal: true })
    expect(fillValue(scope, '{{trigger.data.who}}')).toBe('{{trigger.data.who}}')
    expect(fillValue(scope, '$env.PORTAL_PASSWORD')).toBe('$env.PORTAL_PASSWORD')
  })
})

/**
 * The secret parts of a typed value: each `$env` value it is filled in from,
 * so a picture covers one the page shows alone.
 */
describe('envValuesOf', () => {
  test('answers each environment value a written value reads, once', () => {
    const scope = scopeOf({ envLookup: { PORTAL_PASSWORD: 'Correct-Horse-9', PIN: '4821' } })
    expect(envValuesOf(scope, 'Bearer {{$env.PORTAL_PASSWORD}}')).toEqual(['Correct-Horse-9'])
    expect(envValuesOf(scope, '$env.PIN-$env.PORTAL_PASSWORD-$env.PIN')).toEqual([
      '4821',
      'Correct-Horse-9',
    ])
  })

  test('answers nothing for a value that reads no environment, or one left as written', () => {
    expect(envValuesOf(scopeOf({}), 'Invoice export {{trigger.data.who}}')).toEqual([])
    expect(envValuesOf(scopeOf({ propsFinal: true }), '$env.PORTAL_PASSWORD')).toEqual([])
    expect(envValuesOf(scopeOf({}), '$env.UNSET_VARIABLE')).toEqual([])
  })
})
