/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withOperatorLocales } from './console-locale-service'
import type { App } from '@/domain/models/app'

const consoleApp = {
  name: 'console',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
  },
} as unknown as App

const operatorWith = (supported: readonly Record<string, string>[]): App =>
  ({ name: 'shop', languages: { default: 'en', supported } }) as unknown as App

describe('withOperatorLocales', () => {
  test('a console language the app also declares takes the app region', () => {
    const adopted = withOperatorLocales(
      consoleApp,
      operatorWith([{ code: 'en', locale: 'en-GB', label: 'English' }])
    )
    expect(adopted.languages?.supported.map((language) => language.locale)).toEqual([
      'en-GB',
      'fr-FR',
    ])
    expect(adopted.languages?.supported[0]?.label).toBe('English')
  })

  test('a language the app does not declare keeps the console region', () => {
    const adopted = withOperatorLocales(
      consoleApp,
      operatorWith([{ code: 'fr', locale: 'fr-CA', label: 'Français' }])
    )
    expect(adopted.languages?.supported.map((language) => language.locale)).toEqual([
      'en-US',
      'fr-CA',
    ])
  })

  test('nothing to adopt answers the console itself', () => {
    expect(withOperatorLocales(consoleApp, { name: 'shop' } as unknown as App)).toBe(consoleApp)
    expect(
      withOperatorLocales(consoleApp, operatorWith([{ code: 'en', locale: 'en-US', label: 'E' }]))
    ).toBe(consoleApp)
  })
})
