/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveFilePreviews, type PreviewFile } from './file-preview-resolver'
import type { DataSourceDb } from './data-source-contracts'
import type { SignFileUrl } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

const app = {
  name: 'repair-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'website' }, { name: 'showroom' }],
  tables: [
    {
      id: 1,
      name: 'repairs',
      fields: [
        { id: 1, name: 'invoice', type: 'single-attachment' },
        { id: 2, name: 'sketches', type: 'multiple-attachments' },
        { id: 3, name: 'photos', type: 'multiple-attachments', bucket: 'showroom' },
        { id: 4, name: 'notes', type: 'single-line-text' },
      ],
    },
  ],
} as unknown as App

/** The files a preview of `field` draws for a stored value, and what was asked of the signer. */
const drawn = async (field: string, value: unknown, refusedScope?: 'record' | 'bucket') => {
  const asked: string[] = []
  const signFileUrl: SignFileUrl = async (bucket, key, scope, display) => {
    asked.push([bucket, key, scope, display ?? 'download'].join(' '))
    return scope === refusedScope ? undefined : `/api/buckets/${bucket}/signed?path=${key}`
  }
  const page = {
    name: 'repair',
    path: '/repairs/:id',
    components: [
      {
        type: 'file-preview',
        field,
        props: { _recordTable: 'repairs', _recordValue: value },
      },
    ],
  } as unknown as Page
  const resolved = await resolveFilePreviews(page, {
    app,
    db: { signFileUrl } as unknown as DataSourceDb,
  })
  const [preview] = (resolved.components ?? []) as readonly {
    readonly props?: { readonly _previewFiles?: readonly PreviewFile[] }
  }[]
  return { files: preview?.props?._previewFiles ?? [], asked }
}

describe('where a column keeps its files', () => {
  test('a column naming no bucket is signed on the built-in one, through the record', async () => {
    const { files, asked } = await drawn('invoice', { key: 'k.png', name: 'Invoice.png' })
    expect(files).toEqual([
      { name: 'Invoice.png', type: 'image/png', url: '/api/buckets/system/signed?path=k.png' },
    ])
    expect(asked).toEqual(['system k.png record download'])
  })

  test('a column naming a bucket is signed on that one', async () => {
    const { asked } = await drawn('photos', ['a.png'])
    expect(asked).toEqual(['showroom a.png record download'])
  })

  test('a text column never has its value signed as a file of the built-in bucket', async () => {
    const { files, asked } = await drawn('notes', 'payroll.png')
    expect(files).toEqual([])
    expect(asked).toEqual([])
  })

  test('a file the signer refuses is not drawn', async () => {
    const { files } = await drawn('invoice', 'k.png', 'record')
    expect(files).toEqual([])
  })
})

describe('a several-file cell read back as text', () => {
  test('each key of the stored list is a file, in order', async () => {
    const { files } = await drawn('photos', '["p/a.png","p/b.png"]')
    expect(files.map((file) => file.name)).toEqual(['a.png', 'b.png'])
  })

  test('each object of the stored list keeps its name, and an empty list draws nothing', async () => {
    const stored = JSON.stringify([
      { key: '1.png', name: 'Front.png' },
      { key: '2.png', name: 'Side.png' },
    ])
    expect((await drawn('sketches', stored)).files.map((file) => file.name)).toEqual([
      'Front.png',
      'Side.png',
    ])
    expect((await drawn('sketches', '[]')).files).toEqual([])
  })

  test('a key that merely begins with a bracket stays one file', async () => {
    const { files } = await drawn('invoice', '[draft] plan.png')
    expect(files.map((file) => file.name)).toEqual(['[draft] plan.png'])
  })
})

describe('a file stored with a link to another bucket than its column', () => {
  const image = '/api/buckets/website/files/k.png'
  const pdf = '/api/buckets/website/files/k.pdf'

  test('is drawn from that link, and nothing is signed', async () => {
    const { files, asked } = await drawn('invoice', { url: image, name: 'Old.png' })
    expect(files).toEqual([{ name: 'Old.png', type: 'image/png', url: image }])
    expect(asked).toEqual([])
  })

  test('frames a PDF only when the reader may sign on the bucket the link names', async () => {
    const admitted = await drawn('invoice', { url: pdf, name: 'Old.pdf' })
    expect(admitted.asked).toEqual(['website k.pdf bucket inline'])
    expect(admitted.files[0]?.frameUrl).toBe('/api/buckets/website/signed?path=k.pdf')

    const refused = await drawn('invoice', { url: pdf, name: 'Old.pdf' }, 'bucket')
    expect(refused.files).toEqual([{ name: 'Old.pdf', type: 'application/pdf', url: pdf }])
  })

  test('is not drawn when the link climbs out of the bucket', async () => {
    const { files } = await drawn('invoice', { url: '/api/buckets/website/files/../../x.png' })
    expect(files).toEqual([])
  })
})
