/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  MigratedPages,
  PENDING_PAGES_REPORT,
  type MigratedPagesConverter,
} from '@/application/ports/services/migrated-pages'
import { planMigration, type PlanInput } from './plan'
import { convertMigratedPages, migratedPagesTargetOf, type MigratedPagesRun } from './plan-pages'
import type { ImportInput } from './input'
import type { MigratedPagesReport } from '@/domain/models/app/design/adapters/pages/migrate/migrated-pages-report'
import type { ExtractedForm } from '@/domain/models/import/extracted-form'
import type { ImportDomain } from '@/domain/models/import/import-source'

const EXPORT: ImportInput = {
  display: './site.zip',
  path: '/tmp/site.zip',
  kind: 'file',
  manifest: undefined,
  exportKind: 'zip',
  stem: 'site',
  raw: new Map([['raw/site.zip', new Uint8Array()]]),
}

const CONTACT_PAGE = {
  name: 'contact',
  path: '/contact',
  components: [
    { type: 'text', element: 'h1', content: 'Book a mooring' },
    { type: 'form', formRef: 'mooring-request' },
  ],
}

const MOORING: ExtractedForm = {
  sourceId: '/contact#form-0',
  name: 'mooring-request',
  fields: [
    { name: 'name', inputType: 'text', required: true },
    { name: 'email', inputType: 'email', required: true },
  ],
}

const REPORT: MigratedPagesReport = {
  status: 'converted',
  source: 'webflow',
  facts: 'webflow/2.2.2',
  created: [{ name: 'contact', path: '/contact', file: 'contact.html', nodes: 2 }],
  refused: [],
  unbound: [],
  unmapped: [],
  offScale: [],
  forms: [
    {
      page: 'contact',
      node: 'contact:/components/1',
      form: 'mooring-request',
      sourceId: '/contact#form-0',
    },
  ],
  literalTokens: [],
  leftBehind: [],
  structure: [{ page: 'contact', nodes: 2, depth: 1, types: { text: 1, form: 1 } }],
  templates: { created: false },
}

/** A converter that returns one synthetic page and its form, whatever the snapshot. */
const FAKE: MigratedPagesConverter = {
  planMigratedPages: () => ({ pages: [CONTACT_PAGE], report: REPORT, forms: [MOORING] }),
}

const convert = (converter: MigratedPagesConverter): MigratedPagesRun =>
  Effect.runSync(
    convertMigratedPages(EXPORT, 'webflow').pipe(Effect.provideService(MigratedPages, converter))
  )

const plan = (
  run: MigratedPagesRun,
  options: {
    readonly parsed?: unknown
    readonly only?: readonly ImportDomain[]
    readonly prefix?: string
  } = {}
) => {
  const input: PlanInput = {
    tool: 'webflow',
    source: { pages: true },
    parsed: options.parsed ?? { name: 'harbour-studio' },
    refSources: new Map(),
    only: options.only,
    prefix: options.prefix,
    connection: () => undefined,
    migratedPages: run,
  }
  return planMigration(input)
}

describe('the pages of a migration, through the MigratedPages port', () => {
  test('reports the pages as pending while no converter is installed', async () => {
    const run = convert({ planMigratedPages: undefined })
    expect(run).toEqual({ kind: 'pending' })
    const planned = await plan(run)
    expect(planned.sections.pages).toEqual(PENDING_PAGES_REPORT)
    expect(planned.additions.pages).toEqual([])
  })

  test("carries the converter's page and its form into one migrated app", async () => {
    const planned = await plan(convert(FAKE))
    expect(planned.additions.pages).toEqual([CONTACT_PAGE])
    expect(planned.additions.forms.map((form) => form['name'])).toEqual(['mooring-request'])
    expect(planned.additions.tables.map((table) => table['name'])).toEqual([
      'mooring_request_responses',
    ])
    expect(planned.sections.forms?.created[0]?.responses).toBe(0)
    expect(planned.seed).toBeUndefined()
    expect(planned.sections.pages).toEqual(REPORT)
  })

  test('refuses the page whose form the run does not emit, and writes the rest of the plan without it', async () => {
    const planned = await plan(convert(FAKE), { only: ['pages'] })
    expect(planned.additions.pages).toEqual([])
    expect(planned.additions.forms).toEqual([])
    const section = planned.sections.pages
    expect(section?.status).toBe('converted')
    if (section?.status !== 'converted') return
    expect(section.created).toEqual([])
    expect(section.refused).toEqual([
      expect.objectContaining({ page: 'contact', reason: 'dangling-form-reference' }),
    ])
  })

  test('refuses a page whose name the config already holds, never touching it', async () => {
    const existing = { name: 'contact', path: '/reach-us', components: [] }
    const planned = await plan(convert(FAKE), {
      parsed: { name: 'harbour-studio', pages: [existing] },
    })
    expect(planned.additions.pages).toEqual([])
    const section = planned.sections.pages
    expect(section?.status === 'converted' ? section.refused[0]?.reason : undefined).toBe(
      'page-name-collision'
    )
  })

  test('rewrites every formRef to the name the forms mapper gave its form, and keeps the page names', async () => {
    const long = 'harbour-office-seasonal-mooring-request-and-waiting-list'
    const page = {
      name: 'contact',
      path: '/contact',
      components: [{ type: 'container', children: [{ type: 'form', formRef: long }] }],
    }
    const converter: MigratedPagesConverter = {
      planMigratedPages: () => ({
        pages: [page],
        report: {
          ...REPORT,
          forms: [{ ...(REPORT.forms[0] as MigratedPagesReport['forms'][number]), form: long }],
        },
        forms: [{ ...MOORING, name: long }],
      }),
    }
    const planned = await plan(convert(converter), { prefix: 'old-' })
    const [form] = planned.additions.forms.map((entry) => String(entry['name']))
    expect(form).toStartWith('old-')
    expect(form).not.toBe(long)
    expect(planned.additions.pages.map((entry) => entry['name'])).toEqual(['contact'])
    expect(JSON.stringify(planned.additions.pages)).toContain(`"formRef":"${form}"`)
    expect(JSON.stringify(planned.additions.pages)).not.toContain(long)
    const section = planned.sections.pages
    expect(section?.status === 'converted' ? section.forms[0]?.form : undefined).toBe(form)
    expect(section?.status === 'converted' ? section.refused : undefined).toEqual([])
  })
})

describe('migratedPagesTargetOf', () => {
  test('hands the converter the spacing scale the config declares, lengths only', () => {
    expect(
      migratedPagesTargetOf({
        name: 'x',
        design: { spacing: { '4': '1rem', '8': '2rem', bad: 3 } },
      })
    ).toEqual({ spacing: { '4': '1rem', '8': '2rem' } })
  })

  test('hands over nothing when the config declares no scale', () => {
    expect(migratedPagesTargetOf({ name: 'x' })).toEqual({})
    expect(migratedPagesTargetOf({ design: { spacing: ['1rem'] } })).toEqual({})
    expect(migratedPagesTargetOf(undefined)).toEqual({})
  })

  test('passes the target through the port to the installed converter', () => {
    const seen: unknown[] = []
    const converter: MigratedPagesConverter = {
      planMigratedPages: (_snapshot, target) => {
        seen.push(target)
        return { pages: [], report: REPORT, forms: [] }
      },
    }
    Effect.runSync(
      convertMigratedPages(EXPORT, 'webflow', { spacing: { '4': '1rem' } }).pipe(
        Effect.provideService(MigratedPages, converter)
      )
    )
    expect(seen).toEqual([{ spacing: { '4': '1rem' } }])
  })

  test('a titled form renamed by the forms mapper takes its page formRef with it', async () => {
    const converter: MigratedPagesConverter = {
      planMigratedPages: () => ({
        pages: [CONTACT_PAGE],
        report: REPORT,
        forms: [{ ...MOORING, title: 'Book a berth' }],
      }),
    }
    const planned = await plan(convert(converter))
    const [form] = planned.additions.forms.map((entry) => String(entry['name']))
    expect(form).toBe('book-a-berth')
    expect(JSON.stringify(planned.additions.pages)).toContain('"formRef":"book-a-berth"')
    const section = planned.sections.pages
    expect(section?.status === 'converted' ? section.refused : undefined).toEqual([])
    expect(section?.status === 'converted' ? section.forms[0]?.form : undefined).toBe(form)
  })
})
