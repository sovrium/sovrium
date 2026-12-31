/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A template's `$variable` placeholders fill every option it holds, and a
 * placement may pass a `$record.*` binding as a value. When that placement sits
 * in a named slot of a record-bound row, the binding reaches the option through
 * the reference expansion (at the front of the page pipeline) and is filled from
 * the record by the row's substitution afterwards, so the record value meets the
 * same checks as a binding the author wrote in place: an address the record
 * begins is held to the address check, a navigate target to the redirect check,
 * and a `content` stays text.
 *
 * A template list (a specimen's component, a board's card) is not expanded at
 * the front: the row fills the placement's values and the renderer resolves the
 * reference at draw time, holding every address the template opens on one of
 * those values to the same check.
 */

import { describe, expect, test } from 'bun:test'
import {
  buildNavigateClick,
  type NavigateButtonAction,
} from '@/presentation/render/elements/button-navigate-action'
import { resolveUnexpandedReference } from '@/presentation/render/registry/component-resolution'
import { expandMatchedPageReferences } from './component-reference-expansion'
import { substituteRecordInComponent } from './record-substitution'
import type { Components } from '@/domain/models/app/components'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'

const templates = [
  {
    name: 'record-pin',
    type: 'marker',
    href: '$link',
    content: '$label',
    children: [
      {
        type: 'button',
        content: 'Open',
        action: { type: 'navigate', path: '$link' },
      },
    ],
  },
] as unknown as Components

/** A row template: a card whose `footer` slot places the template with record values. */
const rowTemplate = {
  type: 'card',
  footer: [{ $ref: 'record-pin', vars: { link: '$record.website', label: '$record.name' } }],
}

const expandedRow = (): Component => {
  const page = { name: 'p', path: '/p', components: [rowTemplate] } as unknown as Page
  const expanded = expandMatchedPageReferences({ page }, templates)
  return (expanded?.page.components ?? [])[0] as unknown as Component
}

const footerOf = (row: Component): Readonly<Record<string, unknown>> =>
  ((row as unknown as { readonly footer: readonly unknown[] }).footer[0] ?? {}) as Readonly<
    Record<string, unknown>
  >

describe('a template placed in a slot of a record-bound row, its values passed from the record', () => {
  test('the expansion fills the options with the binding, not with a value', () => {
    const pin = footerOf(expandedRow())
    expect(pin['href']).toBe('$record.website')
    expect(pin['content']).toBe('$record.name')
  })

  test('a record address the check refuses never becomes the option or the navigate target', () => {
    const row = substituteRecordInComponent(expandedRow(), {
      website: 'javascript:alert(1)',
      name: 'Ada',
    })
    // The expansion's own marker remembers the placement's values; it is never drawn.
    const { _expandedReference: _marker, ...drawn } = footerOf(row)
    expect(drawn['href']).toBeUndefined()
    expect(JSON.stringify(drawn)).not.toContain('javascript:')
  })

  test('a record address the check admits is written', () => {
    const pin = footerOf(
      substituteRecordInComponent(expandedRow(), { website: 'https://example.com/', name: 'Ada' })
    )
    expect(pin['href']).toBe('https://example.com/')
  })

  test('a record value written as markup stays the text of the content', () => {
    const pin = footerOf(
      substituteRecordInComponent(expandedRow(), {
        website: 'https://example.com/',
        name: '<img src=x onerror=alert(1)>',
      })
    )
    // Kept as the text it is, and pinned so the content is drawn as text.
    expect(pin['content']).toBe('<img src=x onerror=alert(1)>')
    expect((pin['props'] as Readonly<Record<string, unknown>>)['data-content-plain-text']).toBe(
      true
    )
  })
})

const specimenRow = (website: string): Readonly<Record<string, unknown>> => {
  const page = {
    name: 'p',
    path: '/p',
    components: [
      {
        type: 'card',
        children: [
          {
            type: 'specimen',
            component: { $ref: 'record-pin', vars: { link: '$record.website', label: 'Site' } },
          },
        ],
      },
    ],
  } as unknown as Page
  const expanded = expandMatchedPageReferences({ page }, templates)
  const row = substituteRecordInComponent(
    (expanded?.page.components ?? [])[0] as unknown as Component,
    { website }
  ) as unknown as { readonly children: readonly { readonly component: unknown }[] }
  return row.children[0]?.component as Readonly<Record<string, unknown>>
}

const drawn = (reference: Readonly<Record<string, unknown>>) => {
  const resolution = resolveUnexpandedReference(
    reference['$ref'] as string,
    templates,
    reference['vars'] as Record<string, unknown>
  )
  return resolution.kind === 'drawn'
    ? (resolution.component as unknown as Readonly<Record<string, unknown>>)
    : undefined
}

describe('a template placed in a template list of a record-bound row', () => {
  test('an address the check refuses is cleared at draw time', () => {
    const pin = drawn(specimenRow('javascript:alert(1)'))
    expect(pin?.['href']).toBeUndefined()
    // The navigate target is judged where the button is drawn, and goes nowhere.
    const button = (pin?.['children'] as readonly { readonly action: NavigateButtonAction }[])[0]
    expect(button && buildNavigateClick(button.action, undefined)).toBeUndefined()
  })

  test('an address the check admits is drawn', () => {
    expect(drawn(specimenRow('https://example.com/'))?.['href']).toBe('https://example.com/')
  })
})
