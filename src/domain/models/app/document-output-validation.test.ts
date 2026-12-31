/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from './app'
import { validateDocumentOutputBuckets } from './document-output-validation'

const renderStep = (output: Record<string, unknown>) => ({
  name: 'render',
  type: 'document',
  operator: 'generateImage',
  props: {
    template: { asset: 'templates/badge.svg' },
    output: { filename: 'badge.png', ...output },
  },
})

const app = (output: Record<string, unknown>, where: 'automation' | 'template' = 'automation') =>
  Schema.decodeSync(AppSchema)({
    name: 'events',
    buckets: [{ name: 'badges' }, { name: 'archive' }],
    tables: [
      {
        id: 1,
        name: 'attendees',
        fields: [
          { id: 1, name: 'badge', type: 'single-attachment', bucket: 'badges' },
          { id: 2, name: 'photo', type: 'single-attachment' },
        ],
      },
    ],
    ...(where === 'template'
      ? { actions: [{ name: 'render-badge', action: renderStep(output) }] }
      : {
          automations: [
            {
              name: 'attach-badge',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [renderStep(output)],
            },
          ],
        }),
  })

const attachTo = (field: string, table = 'attendees') => ({ table, record: '1', field })

describe('validateDocumentOutputBuckets', () => {
  test('attachTo without a bucket, or with the field bucket, passes', () => {
    expect(validateDocumentOutputBuckets(app({ attachTo: attachTo('badge') }))).toEqual([])
    expect(
      validateDocumentOutputBuckets(app({ attachTo: attachTo('badge'), bucket: 'badges' }))
    ).toEqual([])
  })

  test('a different bucket is refused, naming both', () => {
    const [message] = validateDocumentOutputBuckets(
      app({ bucket: 'archive', attachTo: attachTo('badge') })
    )
    expect(message).toContain('"archive"')
    expect(message).toContain('"badges"')
    expect(message).toContain('step "render"')
  })

  test('a field bound to no bucket writes to system', () => {
    const [message] = validateDocumentOutputBuckets(
      app({ bucket: 'archive', attachTo: attachTo('photo') })
    )
    expect(message).toContain('"system"')
  })

  test('a reusable action template is checked too, and named', () => {
    const [message] = validateDocumentOutputBuckets(
      app({ bucket: 'archive', attachTo: attachTo('badge') }, 'template')
    )
    expect(message).toContain('action template "render-badge"')
    expect(message).toContain('"badges"')
  })

  test('a table or field only known at run time is left to the run', () => {
    expect(
      validateDocumentOutputBuckets(
        app({ bucket: 'archive', attachTo: attachTo('$field', '$table') }, 'template')
      )
    ).toEqual([])
  })

  test('a bucket without attachTo is refused, naming the step, the bucket and attachTo', () => {
    const [message] = validateDocumentOutputBuckets(app({ bucket: 'badges' }))
    expect(message).toContain('step "render"')
    expect(message).toContain('"badges"')
    expect(message).toContain('attachTo')
  })

  test('an output with neither bucket nor attachTo is temporary and passes', () => {
    expect(validateDocumentOutputBuckets(app({}))).toEqual([])
  })
})
