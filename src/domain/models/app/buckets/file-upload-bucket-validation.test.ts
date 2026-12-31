/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '../app'
import { validateFileUploadBuckets } from './file-upload-bucket-validation'

const uploadStep = (bucket: string) => ({
  name: 'storeFile',
  type: 'file',
  operator: 'upload',
  props: { source: '{{trigger.data.fileData}}', bucket },
})

const app = (bucket: string, where: 'automation' | 'template' = 'automation') =>
  Schema.decodeSync(AppSchema)({
    name: 'inbox',
    buckets: [{ name: 'message-attachments' }],
    ...(where === 'template'
      ? { actions: [{ name: 'store-attachment', action: uploadStep(bucket) }] }
      : {
          automations: [
            {
              name: 'mirror',
              trigger: { type: 'webhook', method: 'POST' },
              actions: [uploadStep(bucket)],
            },
          ],
        }),
  })

describe('validateFileUploadBuckets', () => {
  test('accepts a declared bucket and the built-in system bucket', () => {
    expect(validateFileUploadBuckets(app('message-attachments'))).toEqual([])
    expect(validateFileUploadBuckets(app('system'))).toEqual([])
  })

  test('refuses an undeclared bucket in an automation, naming it and the step', () => {
    const [message] = validateFileUploadBuckets(app('message-attachment'))
    expect(message).toContain('automation "mirror", step "storeFile"')
    expect(message).toContain('"message-attachment" is not declared')
  })

  test('refuses an undeclared bucket in an action template', () => {
    const [message] = validateFileUploadBuckets(app('archive', 'template'))
    expect(message).toContain('action template "store-attachment"')
    expect(message).toContain('"archive"')
  })

  test('refuses an undeclared bucket in a computer import or export, naming the kind and the step', () => {
    const computerApp = Schema.decodeSync(AppSchema)({
      name: 'desk',
      buckets: [{ name: 'quotes' }],
      automations: [
        {
          name: 'take-invoice',
          trigger: { type: 'manual' },
          actions: [
            {
              name: 'importInvoice',
              type: 'computer',
              operator: 'import',
              props: { folder: 'invoices', path: 'f.pdf', bucket: 'invoice-archive' },
            },
            {
              name: 'exportQuote',
              type: 'computer',
              operator: 'export',
              props: { bucket: 'quotes', key: 'q.pdf', folder: 'quotes', path: 'q.pdf' },
            },
          ],
        },
      ],
    })
    const messages = validateFileUploadBuckets(computerApp)
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('step "importInvoice"')
    expect(messages[0]).toContain('computer/import bucket "invoice-archive" is not declared')
  })
})
