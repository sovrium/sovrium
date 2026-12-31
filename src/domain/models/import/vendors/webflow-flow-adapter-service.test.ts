/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { adaptWebflowFlows, WEBFLOW_WEBHOOKS_PATH } from './webflow-flow-adapter-service'

const SITE = '580e63e98c9a982ac9b8b741'

const webhook = (id: string, triggerType: string, filter?: string) => ({
  id,
  triggerType,
  url: 'https://hooks.example.com/catch/123/abc',
  siteId: SITE,
  ...(filter === undefined ? {} : { filter: { name: filter } }),
})

const FORMS = {
  forms: [
    {
      id: 'form-quote',
      displayName: 'Quote Request',
      fields: [
        { f1: { displayName: 'Company', type: 'Plain' } },
        { f2: { displayName: 'Work email', type: 'Email' } },
      ],
    },
  ],
  pagination: { limit: 100, offset: 0, total: 1 },
}

const files = (entries: Readonly<Record<string, unknown>>) => new Map(Object.entries(entries))

describe('adaptWebflowFlows', () => {
  test('turns a form_submission webhook into a form trigger and a request to its destination', () => {
    const read = adaptWebflowFlows({
      siteId: SITE,
      files: files({
        [WEBFLOW_WEBHOOKS_PATH]: { webhooks: [webhook('wh1', 'form_submission', 'Quote Request')] },
        'raw/forms/page-0001.json': FORMS,
      }),
    })
    expect(read.flows).toHaveLength(1)
    const [flow] = read.flows
    expect(flow?.tool).toBe('webflow')
    expect(flow?.trigger).toEqual({ kind: 'form', form: 'form-quote' })
    expect(flow?.edges).toEqual([{ from: 'trigger', to: 'forward' }])
    const [step] = flow?.steps ?? []
    expect(step).toMatchObject({
      kind: 'http',
      method: 'POST',
      url: 'https://hooks.example.com/catch/123/abc',
      urlEnv: 'WEBFLOW_WEBHOOK_QUOTE_REQUEST_URL',
      body: {
        triggerType: 'form_submission',
        payload: { name: 'Quote Request', siteId: SITE, formId: 'form-quote' },
      },
    })
    expect(JSON.stringify(step)).toContain('"path":["Work email"]')
  })

  test('sends each field under the column its imported form stores it in', () => {
    const read = adaptWebflowFlows({
      siteId: SITE,
      files: files({
        [WEBFLOW_WEBHOOKS_PATH]: { webhooks: [webhook('wh1', 'form_submission', 'Quote Request')] },
        'raw/forms/page-0001.json': FORMS,
      }),
      columnOf: (formId, field) =>
        formId === 'form-quote' ? field.toLowerCase().replace(' ', '_') : undefined,
    })
    expect(JSON.stringify(read.flows[0]?.steps[0])).toContain('"path":["work_email"]')
  })

  test('says the integration now fires from Sovrium, naming the host and never the path', () => {
    const read = adaptWebflowFlows({
      siteId: SITE,
      files: files({
        [WEBFLOW_WEBHOOKS_PATH]: { webhooks: [webhook('wh1', 'form_submission', 'Quote Request')] },
      }),
    })
    const [note] = read.notes
    expect(note?.reason).toContain('now fires from Sovrium')
    expect(note?.reason).toContain('hooks.example.com')
    expect(note?.reason).not.toContain('/catch/123')
    expect(note?.reason).toContain('fields')
    expect(read.flows[0]?.trigger).toEqual({ kind: 'form', form: 'Quote Request' })
  })

  test('names one env variable per webhook, numbering a form that has several', () => {
    const read = adaptWebflowFlows({
      siteId: SITE,
      files: files({
        [WEBFLOW_WEBHOOKS_PATH]: {
          webhooks: [
            webhook('a', 'form_submission', 'Contact'),
            webhook('b', 'form_submission', 'Contact'),
            webhook('c', 'form_submission'),
          ],
        },
      }),
    })
    expect(read.flows.map((flow) => (flow.steps[0] as { urlEnv?: string }).urlEnv)).toEqual([
      'WEBFLOW_WEBHOOK_CONTACT_URL',
      'WEBFLOW_WEBHOOK_CONTACT_2_URL',
      'WEBFLOW_WEBHOOK_ANY_FORM_URL',
    ])
  })

  test('an unfiltered webhook watches every form', () => {
    const read = adaptWebflowFlows({
      siteId: SITE,
      files: files({ [WEBFLOW_WEBHOOKS_PATH]: { webhooks: [webhook('wh1', 'form_submission')] } }),
    })
    expect(read.flows[0]?.trigger).toEqual({ kind: 'form', form: 'any form of the site' })
    expect(read.flows[0]?.name).toBe('Webflow form submission')
  })

  test('reports Logic, other trigger types and the lists the token could not read', () => {
    const read = adaptWebflowFlows({
      siteId: SITE,
      files: files({
        [WEBFLOW_WEBHOOKS_PATH]: {
          webhooks: [webhook('wh1', 'site_publish'), webhook('wh2', 'site_publish')],
        },
        'raw/sovrium-unread.json': [{ resource: 'forms', status: 403, scope: 'forms:read' }],
      }),
    })
    expect(read.flows).toEqual([])
    const whats = read.neverImportable.map((item) => item.what)
    expect(whats[0]).toBe('Webflow Logic flows')
    expect(whats).toContain('Webflow "site_publish" webhooks')
    expect(whats.filter((what) => what.includes('site_publish'))).toHaveLength(1)
    expect(read.neverImportable.find((item) => item.what === 'Webflow forms')?.reason).toContain(
      'forms:read'
    )
  })

  test('a snapshot with no webhook list still reports Logic', () => {
    const read = adaptWebflowFlows({ siteId: SITE, files: new Map() })
    expect(read.flows).toEqual([])
    expect(read.neverImportable.map((item) => item.what)).toEqual(['Webflow Logic flows'])
  })
})
