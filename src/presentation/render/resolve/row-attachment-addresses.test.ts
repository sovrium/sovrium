/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from 'bun:test'
import { recordAddresser } from './row-attachment-addresses'
import type { App } from '@/domain/models/app'

const app = {
  name: 'repair-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'website' }],
  tables: [
    { id: 1, name: 'repairs', fields: [{ id: 1, name: 'invoice', type: 'single-attachment' }] },
  ],
} as unknown as App

/** What a page bound to one record reads of its file, and the buckets asked for a signature. */
const addressed = async (invoice: unknown) => {
  const signedOn: string[] = []
  const address = recordAddresser(app, async (bucket, key) => {
    signedOn.push(bucket)
    return `/api/buckets/${bucket}/signed?path=${key}`
  })
  const { record } = await address({ href: '$record.invoice.url' }, { invoice }, 'repairs')
  return { drawn: Object.values(record), signedOn }
}

test('a file is signed on the bucket of its column', async () => {
  const { drawn, signedOn } = await addressed({
    key: 'k.pdf',
    url: '/api/buckets/system/files/k.pdf',
  })
  expect(drawn).toContain('/api/buckets/system/signed?path=k.pdf')
  expect(signedOn).toEqual(['system'])
})

test('a file stored with a link to another bucket keeps that link, and nothing is signed', async () => {
  const link = '/api/buckets/website/files/k.pdf'
  const { drawn, signedOn } = await addressed({ key: 'k.pdf', url: link })
  expect(drawn).toContain(link)
  expect(signedOn).toEqual([])
})
