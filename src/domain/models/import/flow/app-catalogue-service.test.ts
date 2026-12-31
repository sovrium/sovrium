/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { operation } from './app-catalogue'
import {
  appWordOf,
  catalogueActionOf,
  catalogueConnection,
  catalogueEntryOf,
  declaredParamsOf,
  skeletonConnection,
  skeletonEnvOf,
  skeletonSlugOf,
} from './app-catalogue-service'

describe('declaredParamsOf', () => {
  test('lists every parameter, and the required and path ones apart', () => {
    expect(
      declaredParamsOf([
        {
          name: 'put-webhook',
          params: {
            form_id: { in: 'path' },
            url: { in: 'body', required: true },
            secret: { in: 'body' },
          },
        },
        { name: 'bare' },
        { params: {} },
      ])
    ).toEqual({
      operations: { 'put-webhook': ['form_id', 'url', 'secret'], bare: [] },
      required: { 'put-webhook': ['form_id', 'url'], bare: [] },
    })
  })
})

describe('catalogueActionOf', () => {
  test('finds a Zapier step by its app whatever the version or platform suffix', () => {
    const action = 'create_fillable_template_async'
    expect(catalogueActionOf('zapier', 'PDFfillerCLIAPI@1.2.0', action, 'step')?.entry.slug).toBe(
      'pdffiller'
    )
    expect(catalogueActionOf('zapier', 'PDFfillerAPI', action, 'step')?.entry.slug).toBe(
      'pdffiller'
    )
  })

  test('holds no app the library holds: a promoted app is found nowhere here', () => {
    expect(
      catalogueActionOf('n8n', 'n8n-nodes-base.dropbox', 'file.upload', 'step')
    ).toBeUndefined()
    expect(catalogueActionOf('zapier', 'DropBoxCLIAPI', 'file', 'step')).toBeUndefined()
    expect(catalogueEntryOf('dropbox')).toBeUndefined()
  })

  test('tells a trigger from a step', () => {
    expect(
      catalogueActionOf('zapier', 'MailParserIOCLIAPI', 'automatic_new_email', 'step')
    ).toBeUndefined()
    expect(
      catalogueActionOf('zapier', 'MailParserIOCLIAPI', 'automatic_new_email', 'trigger')?.entry
        .slug
    ).toBe('mailparser')
  })

  test('an action whose endpoint is unknown names no operation, only why', () => {
    const found = catalogueActionOf(
      'zapier',
      'PDFfillerCLIAPI',
      'create_fillable_template_async',
      'step'
    )
    expect(found?.action.calls).toBeUndefined()
    expect(found?.action.unknown).toContain('pdfFiller')
  })
})

describe('catalogueConnection', () => {
  test('is the entry named, with every operation it declares', () => {
    const pdffiller = catalogueEntryOf('pdffiller')
    if (pdffiller === undefined) throw new Error('fixture')
    const declaring = {
      ...pdffiller,
      operations: [operation({ name: 'fill-document', method: 'POST', path: '/fill' })],
    }
    expect(catalogueConnection(declaring, 'pdffiller-2')).toMatchObject({
      name: 'pdffiller-2',
      type: 'bearer',
      baseUrl: 'https://api.pdffiller.com/v2',
      operations: [{ name: 'fill-document' }],
    })
  })

  test('declares no operations key when the entry has none', () => {
    const pdffiller = catalogueEntryOf('pdffiller')
    if (pdffiller === undefined) throw new Error('fixture')
    expect(catalogueConnection(pdffiller, 'pdffiller')).not.toHaveProperty('operations')
  })
})

describe('skeletons', () => {
  test('are named after the app, as each tool spells it', () => {
    expect(appWordOf('zapier', 'App25273CLIAPI@1.0.3')).toBe('App25273')
    expect(appWordOf('n8n', 'n8n-nodes-base.trello')).toBe('trello')
    expect(appWordOf('make', 'google-sheets:addRow')).toBe('google-sheets')
    expect(skeletonSlugOf('zapier', 'App25273CLIAPI@1.0.3')).toBe('app25273')
  })

  test('read a base URL and a token from env names derived from the slug', () => {
    expect(skeletonEnvOf('google-sheets')).toEqual([
      'GOOGLE_SHEETS_BASE_URL',
      'GOOGLE_SHEETS_TOKEN',
    ])
    expect(skeletonConnection('app25273', 'app25273')).toMatchObject({
      name: 'app25273',
      type: 'bearer',
      baseUrl: '$env.APP25273_BASE_URL',
      props: { token: '$env.APP25273_TOKEN' },
    })
  })
})
