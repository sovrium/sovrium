/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { formEmbeddingPrefills } from './form-embedding-service'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

const embed = (formRef: string, prefill?: Record<string, unknown>) => ({
  type: 'form',
  formRef,
  ...(prefill === undefined ? {} : { inlinePrefill: { prefill } }),
})

const appWith = (components: readonly unknown[]): App =>
  ({ name: 'portal', components }) as unknown as App

/** A page placing the `issue-box` template with `vars`. */
const pageWith = (vars: Record<string, unknown>): Page =>
  ({
    name: 'p',
    path: '/p/:id',
    components: [{ component: 'issue-box', vars }],
  }) as unknown as Page

describe('formEmbeddingPrefills', () => {
  test('finds an embedding at any depth, in a breakpoint and inside a placed template', () => {
    const page = {
      name: 'project',
      path: '/projects/:id',
      components: [
        {
          type: 'tabs',
          children: [
            { type: 'dialog', children: [embed('report-issue', { project: '$parent.id' })] },
          ],
        },
        {
          type: 'container',
          responsive: { md: { children: [embed('report-issue', { project: 'p-7' })] } },
        },
        { $ref: 'issue-box' },
      ],
    } as unknown as Page
    const app = appWith([
      {
        name: 'issue-box',
        type: 'card',
        children: [embed('report-issue', { project: '$record.id' })],
      },
    ])
    expect(formEmbeddingPrefills(app, page, 'report-issue')).toEqual([
      { project: '$parent.id' },
      { project: 'p-7' },
      { project: '$record.id' },
    ])
  })

  test('ignores another form, an embedding with no inline prefill, and a page with no components', () => {
    const page = {
      name: 'home',
      path: '/',
      components: [embed('newsletter', { email: '$user.email' }), embed('report-issue')],
    } as unknown as Page
    expect(formEmbeddingPrefills(appWith([]), page, 'report-issue')).toEqual([])
    expect(
      formEmbeddingPrefills(
        appWith([]),
        { name: 'x', path: '/x' } as unknown as Page,
        'report-issue'
      )
    ).toEqual([])
  })

  test('gives a template prefill the value each placement passes, one page at a time', () => {
    const app = appWith([
      {
        name: 'issue-box',
        type: 'card',
        children: [embed('report-issue', { project: '$project' })],
      },
    ])
    expect(formEmbeddingPrefills(app, pageWith({ project: '$parent.id' }), 'report-issue')).toEqual(
      [{ project: '$parent.id' }]
    )
    expect(
      formEmbeddingPrefills(app, pageWith({ project: '$parent.project' }), 'report-issue')
    ).toEqual([{ project: '$parent.project' }])
    // An input this page leaves out stays the bare name, whatever another page passes.
    expect(formEmbeddingPrefills(app, pageWith({ other: '7' }), 'report-issue')).toEqual([
      { project: '$project' },
    ])
  })

  test('finds a form a page passes into a named slot, in the words of the page', () => {
    const app = appWith([{ name: 'shell', type: 'flex', children: '$slots.aside' }])
    const page = {
      name: 'project',
      path: '/projects/:id',
      components: [
        {
          component: 'shell',
          vars: { project: '7' },
          slots: {
            aside: [
              embed('report-issue', { project: '$parent.id' }),
              embed('report-issue', { project: '$project' }),
            ],
          },
        },
      ],
    } as unknown as Page
    expect(formEmbeddingPrefills(app, page, 'report-issue')).toEqual([
      { project: '$parent.id' },
      { project: '$project' },
    ])
  })

  test("finds an embedding in a card's footer and in a gallery card", () => {
    const page = {
      name: 'project',
      path: '/projects/:id',
      components: [
        {
          type: 'card',
          footer: [{ type: 'container', children: [embed('report-issue', { project: 'p-1' })] }],
        },
        {
          type: 'gallery',
          galleryCard: { children: [embed('report-issue', { project: 'p-2' })] },
        },
      ],
    } as unknown as Page
    expect(formEmbeddingPrefills(appWith([]), page, 'report-issue')).toEqual([
      { project: 'p-1' },
      { project: 'p-2' },
    ])
  })
})
