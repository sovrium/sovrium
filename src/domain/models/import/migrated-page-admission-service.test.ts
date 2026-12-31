/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  admitMigratedPages,
  formRefsOf,
  renameFormRefs,
  renameReportForms,
  withAdmission,
} from './migrated-page-admission-service'
import type { MigratedPagesReport } from '@/domain/models/app/design/adapters/pages/migrate/migrated-pages-report'

const HOME = { name: 'home', path: '/', components: [{ type: 'text', content: 'Hi' }] }
const ABOUT = { name: 'about', path: '/about', components: [] }
const CONTACT = {
  name: 'contact',
  path: '/contact',
  components: [{ type: 'container', children: [{ type: 'form', formRef: 'mooring-request' }] }],
}

const REPORT: MigratedPagesReport = {
  status: 'converted',
  source: 'webflow',
  facts: 'webflow/2.2.2',
  created: [HOME, ABOUT, CONTACT].map((page) => ({
    name: page.name,
    path: page.path,
    file: `${page.name}.html`,
    nodes: 1,
  })),
  refused: [],
  unbound: [],
  unmapped: [],
  offScale: [],
  forms: [],
  literalTokens: [],
  leftBehind: [],
  structure: [HOME, ABOUT, CONTACT].map((page) => ({
    page: page.name,
    nodes: 1,
    depth: 1,
    types: {},
  })),
  templates: { created: false },
}

describe('admitting migrated pages', () => {
  test('finds a formRef at any depth', () => {
    expect(formRefsOf(CONTACT)).toEqual(['mooring-request'])
    expect(formRefsOf([{ a: [{ b: { formRef: 'x' } }] }, 'text', 3])).toEqual(['x'])
  })

  test('takes every page when nothing collides and every form is held', () => {
    const admission = admitMigratedPages([HOME, ABOUT, CONTACT], {
      existingPages: [],
      formNames: new Set(['mooring-request']),
    })
    expect(admission.admitted.map((page) => page['name'])).toEqual(['home', 'about', 'contact'])
    expect(admission.refused).toEqual([])
  })

  test('refuses a page whose name or path the config holds, and a page whose form is not held', () => {
    const admission = admitMigratedPages([HOME, ABOUT, CONTACT], {
      existingPages: [
        { name: 'about', path: '/our-story' },
        { name: 'landing', path: '/' },
      ],
      formNames: new Set(),
    })
    expect(admission.admitted).toEqual([])
    expect(admission.refused.map((finding) => [finding.page, finding.reason])).toEqual([
      ['home', 'page-path-collision'],
      ['about', 'page-name-collision'],
      ['contact', 'dangling-form-reference'],
    ])
    expect(admission.refused[2]?.detail).toContain('mooring-request')
  })

  test('a refused page is listed as refused and no longer as created', () => {
    const admission = admitMigratedPages([HOME, ABOUT, CONTACT], {
      existingPages: [{ name: 'about', path: '/our-story' }],
      formNames: new Set(['mooring-request']),
    })
    const report = withAdmission(REPORT, admission)
    expect(report.created.map((page) => page.name)).toEqual(['home', 'contact'])
    expect(report.structure.map((page) => page.page)).toEqual(['home', 'contact'])
    expect(report.refused).toEqual([expect.objectContaining({ page: 'about' })])
  })

  test('a renamed form takes every reference to it along, at any depth, and nothing else', () => {
    const renames = new Map([['mooring-request', 'old-mooring-request']])
    const renamed = renameFormRefs({ ...CONTACT, formRef: 'other' }, renames)
    expect(formRefsOf(renamed)).toEqual(['other', 'old-mooring-request'])
    expect((renamed as { readonly name: string }).name).toBe('contact')
    const report = renameReportForms(
      {
        ...REPORT,
        forms: [
          {
            page: 'contact',
            node: 'contact:/components/0',
            form: 'mooring-request',
            sourceId: 'f',
          },
        ],
      },
      renames
    )
    expect(report.forms[0]?.form).toBe('old-mooring-request')
  })
})
