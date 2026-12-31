/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { optionLabelMap, withResolvedOptionLabels } from './option-labels'
import type { Languages } from '@/domain/models/app/languages'

const languages = {
  default: 'fr',
  supported: [
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
  ],
  translations: { fr: { 'status.paid': 'Payée' }, en: { 'status.paid': 'Paid' } },
} as unknown as Languages

describe('withResolvedOptionLabels', () => {
  test('resolves each option label in the page language and keeps its colour', () => {
    const meta = withResolvedOptionLabels(
      {
        status: {
          type: 'single-select',
          options: [{ value: 'paid', label: '$t:status.paid', color: '#10B981' }, 'void'],
        },
      },
      languages,
      'fr'
    )
    expect((meta?.['status'] as { options: unknown }).options).toEqual([
      { value: 'paid', label: 'Payée', color: '#10B981' },
      { value: 'void', label: 'void' },
    ])
  })

  test('resolves the options of the choice a lookup copies, apart from its own', () => {
    const meta = withResolvedOptionLabels(
      {
        invoice_status: {
          type: 'lookup',
          drawnAs: 'single-select',
          drawnOptions: [{ value: 'paid', label: '$t:status.paid', color: '#10B981' }],
        },
      },
      languages,
      'fr'
    )
    expect(meta?.['invoice_status']).toEqual({
      type: 'lookup',
      drawnAs: 'single-select',
      drawnOptions: [{ value: 'paid', label: 'Payée', color: '#10B981' }],
    })
  })

  test('leaves a field without options untouched', () => {
    const title = { type: 'single-line-text' }
    expect(withResolvedOptionLabels({ title }, languages, 'fr')?.['title']).toBe(title)
    expect(withResolvedOptionLabels(undefined, languages, 'fr')).toBeUndefined()
  })
})

describe('optionLabelMap', () => {
  test('maps each labelled value to its label in the page language', () => {
    const field = {
      type: 'status',
      options: [
        { value: 'paid', label: '$t:status.paid' },
        { value: 'in_progress', label: 'En cours' },
        'void',
      ],
    }
    expect(optionLabelMap(field, languages, 'en')).toEqual({
      paid: 'Paid',
      in_progress: 'En cours',
    })
  })

  test('is undefined when no option reads differently from its value', () => {
    expect(
      optionLabelMap({ type: 'single-select', options: ['Lead', 'Won'] }, languages, 'fr')
    ).toBeUndefined()
    expect(optionLabelMap({ type: 'single-line-text' }, languages, 'fr')).toBeUndefined()
    expect(optionLabelMap(undefined, languages, 'fr')).toBeUndefined()
  })
})
