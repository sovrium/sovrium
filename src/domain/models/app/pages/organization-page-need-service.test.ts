/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { asEngineBuiltPage } from './engine-built-page-service'
import { barePathOf, needsOrganization } from './organization-page-need-service'
import type { App } from '@/domain/models/app'

const tables = [{ name: 'jobs' }, { name: 'prices' }]
const forms = [{ name: 'ask', submitTo: { table: 'jobs' } }]
const components = [
  { name: 'board', type: 'container', children: [{ type: 'table', table: 'jobs' }] },
]

const appOf = (page: object, organizations: object | null = { sharedTables: ['prices'] }) =>
  ({
    name: 'atelier',
    auth: { strategies: [], ...(organizations === null ? {} : { organizations }) },
    tables,
    forms,
    components,
    pages: [page],
  }) as unknown as App

const needs = (page: object, app = appOf(page)): boolean =>
  needsOrganization(app, (app.pages ?? [])[0]!)

const page = (rest: object) => ({ name: 'p', path: '/p', access: 'authenticated', ...rest })
const reading = (table: string) => ({ type: 'list', dataSource: { table } })

describe('needsOrganization', () => {
  test('a role inside an organisation, in either writing of access', () => {
    expect(needs(page({ access: ['organization:owner'] }))).toBe(true)
    expect(needs(page({ access: { require: ['admin', 'organization:member'] } }))).toBe(true)
    expect(needs(page({ access: ['admin'] }))).toBe(false)
  })

  test('a block about the organisation she works in, but not the one that changes it', () => {
    expect(needs(page({ components: [{ type: 'organization-people' }] }))).toBe(true)
    expect(needs(page({ components: [{ type: 'organization-switcher' }] }))).toBe(false)
  })

  test('the records of a customer table, at any depth and through a template or a form', () => {
    const deep = [{ type: 'container', children: [{ type: 'card', children: [reading('jobs')] }] }]
    expect(needs(page({ components: deep }))).toBe(true)
    expect(needs(page({ components: [{ component: 'board' }] }))).toBe(true)
    expect(needs(page({ components: [{ type: 'form', formRef: 'ask' }] }))).toBe(true)
    expect(needs(page({ components: [reading('prices')] }))).toBe(false)
  })

  test("a template placed in a card's footer counts", () => {
    const footer = [{ type: 'container', children: [{ component: 'board' }] }]
    expect(needs(page({ components: [{ type: 'card', footer }] }))).toBe(true)
  })

  test('never a page open to everyone, nor the two pages themselves', () => {
    const components = [reading('jobs')]
    expect(needs(page({ access: 'all', components }))).toBe(false)
    expect(needs(page({ access: { require: 'all' }, components }))).toBe(false)
    expect(needs({ name: 'p', path: '/p', components })).toBe(false)
    expect(needs(page({ path: '/choose-organization', components }))).toBe(false)
    expect(needs(asEngineBuiltPage(page({ components }), 'open-organization'))).toBe(false)
  })

  test('nothing in an app that serves no organisation', () => {
    const own = page({ components: [reading('jobs')] })
    expect(needs(own, appOf(own, null))).toBe(false)
  })
})

describe('barePathOf', () => {
  test('leaves out a language of the app and a closing slash, and nothing else', () => {
    const app = { languages: { supported: [{ code: 'fr' }] } } as unknown as App
    expect(barePathOf(app, '/fr/open-organization/')).toBe('/open-organization')
    expect(barePathOf(app, '/de/open-organization')).toBe('/de/open-organization')
    expect(barePathOf(app, '/fr')).toBe('/')
    expect(barePathOf({} as App, '/fr/jobs')).toBe('/fr/jobs')
  })
})
