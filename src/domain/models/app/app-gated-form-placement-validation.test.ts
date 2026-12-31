/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateGatedFormPlacements } from './app-gated-form-placement-validation'
import type { App } from '@/domain/models/app'

const app = (countries: unknown, components: readonly unknown[]) =>
  ({
    forms: [{ name: 'volunteers', access: { require: 'all', countries } }],
    pages: [{ name: 'join', path: '/join', components }],
  }) as unknown as App

describe('validateGatedFormPlacements', () => {
  test('refuses a page placing a form with a country rule, naming the page and the form', () => {
    const refusals = validateGatedFormPlacements(
      app({ block: ['SE'] }, [
        { type: 'container', children: [{ type: 'form', formRef: 'volunteers' }] },
      ])
    )
    expect(refusals).toHaveLength(1)
    expect(refusals[0]).toContain('"join"')
    expect(refusals[0]).toContain('"volunteers"')
  })

  test('accepts the placement of a form without a country rule', () => {
    expect(
      validateGatedFormPlacements(app(undefined, [{ type: 'form', formRef: 'volunteers' }]))
    ).toEqual([])
  })

  test('refuses the placement wherever a page draws the form', () => {
    const form = { type: 'form', formRef: 'volunteers' }
    for (const host of [
      { type: 'card', footer: [{ type: 'container', children: [form] }] },
      { type: 'item', media: form },
      { type: 'gallery', galleryCard: { children: [form] } },
    ]) {
      expect(validateGatedFormPlacements(app({ block: ['SE'] }, [host]))).toHaveLength(1)
      expect(validateGatedFormPlacements(app(undefined, [host]))).toEqual([])
    }
  })
})
