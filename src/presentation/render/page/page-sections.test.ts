/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  SECTION_MARK_ATTRIBUTE,
  drawnSections,
  finishInSections,
  lateSlotsOf,
  pageWithHeldSections,
} from './page-sections'
import type { PageSections } from '@/application/ports/services/page-sections'
import type { Page } from '@/domain/models/app/pages'

const system = { system: { endpoint: '/api/automations/forecast/webhook', rowsKey: 'rows' } }
/** Rows the server draws from a system source: a template cloned per row. */
const systemList = {
  type: 'list',
  dataSource: system,
  children: [{ type: 'text', content: '$record.label' }],
}
const tableList = { type: 'list', dataSource: { table: 'deals' } }
const heading = { type: 'text', element: 'h1', content: 'Review' }
const forecast = { type: 'container', element: 'section', children: [heading, systemList] }

const pageOf = (components: readonly unknown[], extra: object = {}): Page =>
  ({ name: 'review', path: '/review', components, ...extra }) as unknown as Page

const markOf = (component: unknown): string | undefined =>
  (component as { props?: Record<string, string> }).props?.[SECTION_MARK_ATTRIBUTE]

describe('lateSlotsOf: which sections may arrive after the rest', () => {
  test('a top-level component of the main region bound, at any depth, to a system source', () => {
    expect(lateSlotsOf(pageOf([heading, forecast, tableList, systemList]), undefined)).toEqual([
      1, 3,
    ])
  })

  test('never a table-bound section: its read is the engine’s own', () => {
    expect(lateSlotsOf(pageOf([heading, tableList]), undefined)).toEqual([])
  })

  test('never an island reading a system source: the page data plan answers it', () => {
    const figure = { type: 'kpi', label: 'Records', dataSource: system }
    expect(lateSlotsOf(pageOf([heading, figure]), undefined)).toEqual([])
  })

  test('never a section whose resolution can change the status', () => {
    const record = { type: 'form', dataSource: { table: 'deals', mode: 'single' } }
    const withRecord = { type: 'container', children: [systemList, record] }
    const withBar = { type: 'container', children: [systemList, { type: 'filter-bar' }] }
    expect(lateSlotsOf(pageOf([withRecord, withBar]), undefined)).toEqual([])
  })

  test('never the banner, the footer or an overlay', () => {
    const header = { type: 'container', element: 'header', children: [systemList] }
    const footer = { type: 'container', element: 'footer', children: [systemList] }
    const dialog = { type: 'dialog', children: [systemList] }
    expect(lateSlotsOf(pageOf([header, heading, dialog, footer]), undefined)).toEqual([])
  })

  test('none on an article, a collection page or a page naming its own main region', () => {
    expect(lateSlotsOf(pageOf([forecast], { markdown: {} }), undefined)).toEqual([])
    expect(lateSlotsOf(pageOf([forecast], { collection: { table: 'posts' } }), undefined)).toEqual(
      []
    )
    const ownMain = {
      type: 'container',
      element: 'main',
      props: { id: 'main-content' },
      children: [forecast],
    }
    expect(lateSlotsOf(pageOf([ownMain]), undefined)).toEqual([])
  })
})

/** A request's sections, recording what the render held. */
const sectionsOf = (options: Partial<PageSections> = {}) => {
  const held = new Map<number, Promise<unknown>>()
  const failures: { readonly slot: number; readonly cause: unknown }[] = []
  const sections: PageSections = {
    nonce: 'n0nce',
    allowed: () => true,
    hold: (slot, document) => {
      held.set(slot, document)
    },
    failed: (slot, cause) => {
      failures.push({ slot, cause })
    },
    ...options,
  }
  return { sections, held, failures }
}

/** The two steps of a page whose resolution decides nothing: the page itself, then `finish`. */
const stagesOf = <R>(finish: (page: Page, bound?: Page) => Promise<R>) => ({
  resolve: async (page: Page) => page,
  draw: finish,
  isPage: () => true,
})

const request = (sections: PageSections | undefined) => ({
  sections,
  templates: undefined,
  sealed: (document: string) => `${document}!`,
  failure: { retryAddress: '/review', words: {} },
})

/** A finish that answers the types of the page's components, in order. */
const typesOf = async (page: Page): Promise<string> =>
  (page.components ?? [])
    .map((component) =>
      markOf(component) === undefined ? (component as { type: string }).type : 'mark'
    )
    .join(',')

/** A finish whose first section fails to resolve and whose second answers no document. */
const failingOrEmpty = async (page: Page): Promise<string | undefined> => {
  const kinds = await typesOf(page)
  if (kinds === 'container,mark') throw new Error('resolution failed')
  return kinds === 'mark,list' ? undefined : kinds
}

/** A finish whose late section, drawn on its own, answers a redirect instead of a document. */
const redirectingSection = async (page: Page): Promise<unknown> => {
  const kinds = await typesOf(page)
  return kinds === 'mark,container' ? { redirect: '/elsewhere', status: 302 } : kinds
}

describe('finishInSections', () => {
  test('finishes the page around its late sections, and each of them on its own, at its position', async () => {
    const { sections, held } = sectionsOf()
    const bound = pageOf([heading, forecast, tableList])
    const document = await finishInSections(bound, stagesOf(typesOf), request(sections))
    expect(document).toBe('text,mark,list')
    expect([...held.keys()]).toEqual([1])
    // Sealed by the last pass over a section's own document.
    expect(await held.get(1)).toBe('mark,container,mark!')
  })

  test('hands the page’s own decisions the page as it was bound', async () => {
    const { sections } = sectionsOf()
    const bound = pageOf([heading, forecast])
    const seen: (Page | undefined)[] = []
    await finishInSections(
      bound,
      stagesOf(async (_page, heldBound) => {
        seen.push(heldBound)
        return 'document'
      }),
      request(sections)
    )
    // The page's document is finished with it; the sections' own without it.
    expect(seen).toEqual([bound, undefined])
  })

  test('a section whose resolution fails, or answers no document, is drawn as its own failure', async () => {
    const { sections, held, failures } = sectionsOf()
    const bound = pageOf([forecast, systemList])
    await finishInSections(bound, stagesOf(failingOrEmpty), request(sections))
    expect(await held.get(0)).toBe('alert,mark!')
    expect(await held.get(1)).toBe('mark,alert!')
    // The request is told of each, by its position and with its cause, to log it as its own.
    expect(failures.map(({ slot }) => slot).toSorted()).toEqual([0, 1])
    expect(failures.every(({ cause }) => cause instanceof Error)).toBe(true)
  })

  test('a section cannot change the answer: a redirect or a refusal it resolves to is drawn as its failure', async () => {
    const { sections, held } = sectionsOf()
    const bound = pageOf([heading, forecast])
    const page = await finishInSections(bound, stagesOf(redirectingSection), request(sections))
    // The page's own answer is the page; the section's redirect never reaches the route.
    expect(page).toBe('text,mark')
    expect(await held.get(1)).toBe('mark,alert!')
  })

  test('a request for the head alone is finished around its late sections and starts none of them', async () => {
    const { sections, held } = sectionsOf({ headOnly: true })
    const drawn: string[] = []
    const answer = await finishInSections(
      pageOf([heading, forecast, tableList]),
      stagesOf(async (page) => {
        drawn.push(await typesOf(page))
        return 'document'
      }),
      request(sections)
    )
    // Everything that decides the status ran, on the page around its sections, once.
    expect(answer).toBe('document')
    expect(drawn).toEqual(['text,mark,list'])
    expect(held.size).toBe(0)
  })

  test('a section whose turn comes once the answer is over is neither read nor drawn', async () => {
    const { sections, held, failures } = sectionsOf({ ended: () => true })
    const drawn: string[] = []
    await finishInSections(
      pageOf([heading, forecast, systemList]),
      stagesOf(async (page) => {
        drawn.push(await typesOf(page))
        return 'document'
      }),
      request(sections)
    )
    await Promise.all(held.values())
    // The page around its sections only: no section's source was called, and none is a failure.
    expect(drawn).toEqual(['text,mark,mark'])
    expect(held.size).toBe(2)
    expect(failures).toEqual([])
  })

  test('a request for the head alone is answered what the page’s components decide', async () => {
    const { sections, held } = sectionsOf({ headOnly: true })
    const answer = await finishInSections(
      pageOf([heading, forecast]),
      { resolve: async () => undefined, draw: async (resolved) => resolved, isPage: () => false },
      request(sections)
    )
    expect(answer).toBeUndefined()
    expect(held.size).toBe(0)
  })

  test('a page its components decide is not drawn starts none of its sections', async () => {
    const { sections, held } = sectionsOf()
    const resolved: string[] = []
    const answer = await finishInSections(
      pageOf([heading, forecast, systemList]),
      {
        // A record bound by a component is missing: the page's 404.
        resolve: async (page: Page) => {
          resolved.push(await typesOf(page))
          return undefined
        },
        draw: async (page: undefined) => page,
        isPage: (page: undefined) => page !== undefined,
      },
      request(sections)
    )
    expect(answer).toBeUndefined()
    // Only the page around its sections was resolved: no section's source was called.
    expect(resolved).toEqual(['text,mark,mark'])
    expect(held.size).toBe(0)
  })

  test('the sections of a page that is drawn start once it is resolved, beside its drawing', async () => {
    const { sections, held } = sectionsOf()
    const order: string[] = []
    await finishInSections(
      pageOf([heading, forecast]),
      {
        resolve: async (page: Page) => {
          order.push(`resolve ${await typesOf(page)}`)
          return page
        },
        draw: async (page: Page) => {
          order.push(`draw ${await typesOf(page)}`)
          return 'document'
        },
        isPage: () => true,
      },
      request(sections)
    )
    await held.get(1)
    expect(order[0]).toBe('resolve text,mark')
    expect(order.toSorted()).toEqual(
      [
        'resolve text,mark',
        'resolve mark,container',
        'draw text,mark',
        'draw mark,container',
      ].toSorted()
    )
  })

  test('is the page whole without a request for sections, or when they are not allowed', async () => {
    const bound = pageOf([heading, forecast])
    expect(await finishInSections(bound, stagesOf(typesOf), request(undefined))).toBe(
      'text,container'
    )
    const { sections, held } = sectionsOf({ allowed: () => false })
    expect(await finishInSections(bound, stagesOf(typesOf), request(sections))).toBe(
      'text,container'
    )
    expect(held.size).toBe(0)
  })
})

describe('the marks of a drawn page', () => {
  test('hold the section they stand for when the document’s decisions are read, never when drawn', async () => {
    const { sections } = sectionsOf()
    const bound = pageOf([heading, forecast])
    const around: Page[] = []
    await finishInSections(
      bound,
      stagesOf(async (page, heldBound) => {
        if (heldBound !== undefined) around.push(pageWithHeldSections(page, heldBound))
        return 'document'
      }),
      request(sections)
    )
    const [mark] = (around[0]?.components ?? []).filter((item) => markOf(item) !== undefined)
    expect((mark as { children?: unknown[] }).children).toEqual([forecast])
    const drawn = drawnSections(around[0]?.components ?? [])
    expect(drawn.map((item) => (item as { children?: unknown }).children)).toEqual([
      undefined,
      undefined,
    ])
  })

  test('a page with no mark is drawn as it is', () => {
    const components = [heading, tableList]
    expect(drawnSections(components)).toBe(components)
  })
})
