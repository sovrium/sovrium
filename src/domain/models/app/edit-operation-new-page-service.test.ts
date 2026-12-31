/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { readAppParts } from './edit-operation-app-parts-service'
import { withNewPage, withPartOnPage, type NewPage } from './edit-operation-new-page-service'
import type { PlanInput } from './edit-operation-plan-service'

const FRAMED = `name: atelier
components:
  - name: layout
    type: container
    inputs: { heading: { kind: text, required: true } }
    children:
      - type: sidebar
        groups:
          - items:
              - { label: '$t:tasks.many', href: /tasks }
              - { label: '$t:home.many', href: /home }
      - { type: text, element: h1, content: $heading }
      - { type: container, children: $children }
tables:
  - { id: 1, name: tasks, label: '$t:tasks.one', labelPlural: '$t:tasks.many', fields: [{ id: 1, name: title, type: single-line-text }] }
pages:
  - name: home
    path: /home
    meta: { title: '$t:home.tab', favicon: ./lune.svg }
    components: [{ component: layout, vars: { heading: '$t:home.many' }, children: [] }]
  - name: tasks
    path: /tasks
    meta: { title: '$t:tasks.tab', favicon: ./lune.svg }
    components:
      - component: layout
        vars: { heading: '$t:tasks.many' }
        children: [{ type: table, dataSource: { table: tasks }, columns: [{ field: title }] }]
languages:
  default: en
  supported: [{ code: en, label: English }, { code: fr, label: Français }]
  translations:
    en: { home.many: Home, home.tab: Home · Lune, tasks.one: Task, tasks.many: Tasks, tasks.tab: Tasks · Lune }
    fr: { home.many: Accueil, home.tab: Accueil · Lune, tasks.one: Tâche, tasks.many: Tâches, tasks.tab: Tâches · Lune }
`

const PLAIN = `name: atelier
tables:
  - { id: 1, name: tasks, fields: [{ id: 1, name: title, type: single-line-text }] }
pages:
  - { name: home, path: /home, components: [{ type: text, content: Hello }] }
`

const LIST = { type: 'table', dataSource: { table: 'tasks' } }

const adding = (text: string, more: Partial<NewPage> = {}) => {
  const input: PlanInput = {
    text,
    parts: readAppParts(Bun.YAML.parse(text)),
    roles: [],
    signIn: false,
  }
  const added = withNewPage(input, text, {
    slug: 'late',
    title: 'Late',
    table: 'tasks',
    forAnyone: true,
    shows: { component: LIST },
    ...more,
  })
  const app = Bun.YAML.parse(added?.text ?? '') as Readonly<Record<string, readonly unknown[]>>
  return { ...added, app, words: added?.words }
}

describe('withNewPage', () => {
  test('makes it a page of the app: its line, its title, its tab, the frame and the columns', () => {
    const { app, menu, words } = adding(FRAMED)
    expect(app['pages']?.at(-1)).toEqual({
      name: 'late',
      path: '/late',
      meta: { title: '$t:late.tab', favicon: './lune.svg' },
      components: [
        {
          component: 'layout',
          vars: { heading: '$t:late.title' },
          children: [{ ...LIST, columns: [{ field: 'title' }] }],
        },
      ],
    })
    const line = { label: '$t:late.title', href: '/late' }
    expect(app['components']).toMatchObject([
      {
        children: [{ groups: [{ items: [{ href: '/tasks' }, line, { href: '/home' }] }] }, {}, {}],
      },
    ])
    const said = { 'late.title': 'Late', 'late.tab': 'Late · Lune' }
    expect(app['languages']).toMatchObject({ translations: { en: said, fr: said } })
    expect(menu).toBe(' It opens from the menu.')
    expect(words).toBe(' Français shows the same words until they are translated.')
  })

  test('says a name of the app in each language, with nothing left to translate', () => {
    const { app, words } = adding(FRAMED, { title: 'Tasks', written: '$t:tasks.many' })
    expect(app['languages']).toMatchObject({
      translations: { en: { 'late.tab': 'Tasks · Lune' }, fr: { 'late.tab': 'Tâches · Lune' } },
    })
    expect(app['pages']?.at(-1)).toMatchObject({
      components: [{ vars: { heading: '$t:tasks.many' } }],
    })
    expect(words).toBe('')
  })

  test('gives a form its line and its title, and no page', () => {
    const form = { name: 'late', title: 'Late', path: '/late' }
    const { app } = adding(FRAMED, { shows: { form } })
    expect(app['forms']).toEqual([{ ...form, title: '$t:late.title' }])
    expect(app['pages']).toHaveLength(2)
  })

  test('gives the page alone to an app whose pages share no frame and no menu', () => {
    const { app, menu, words } = adding(PLAIN)
    expect(app['pages']?.at(-1)).toEqual({ name: 'late', path: '/late', components: [LIST] })
    expect([menu, words]).toEqual(['', ''])
  })
})

const partsOf = (text: string | undefined, index: number) =>
  (Bun.YAML.parse(text ?? '') as { readonly pages: readonly { components: unknown }[] }).pages[
    index
  ]?.components

describe('withPartOnPage', () => {
  test('goes inside the frame the page wears, under what it shows', () => {
    const worn = { component: 'layout', vars: { heading: '$t:tasks.many' } }
    expect(partsOf(withPartOnPage(FRAMED, 'tasks', { type: 'kpi' }), 1)).toEqual([
      { ...worn, children: [{ ...LIST, columns: [{ field: 'title' }] }, { type: 'kpi' }] },
    ])
  })

  test('ends a page that wears no frame', () => {
    expect(partsOf(withPartOnPage(PLAIN, 'home', { type: 'kpi' }), 0)).toEqual([
      { type: 'text', content: 'Hello' },
      { type: 'kpi' },
    ])
  })
})
