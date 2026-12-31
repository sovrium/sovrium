/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateTranslateSteps } from './app-translate-step-validation'

const languages = { default: 'en', supported: [{ code: 'en' }, { code: 'fr' }] }
const products = {
  name: 'products',
  fields: [
    { name: 'name', type: 'single-line-text', translatable: true },
    { name: 'sku', type: 'single-line-text' },
  ],
}

/** An app with one automation holding one translate step of `props`. */
const appWith = (
  props: Readonly<Record<string, unknown>>,
  overrides: Readonly<Record<string, unknown>> = {}
) => ({
  languages,
  tables: [products],
  automations: [
    {
      name: 'translate',
      actions: [
        {
          name: 'translateProduct',
          type: 'ai',
          operator: 'translate',
          props: { table: 'products', record: '1', ...props },
        },
      ],
    },
  ],
  ...overrides,
})

describe('validateTranslateSteps', () => {
  test('accepts a step naming what the app declares, and an app with none', () => {
    expect(validateTranslateSteps(appWith({}))).toBe(true)
    expect(validateTranslateSteps(appWith({ fields: ['name'], from: 'en', to: ['fr'] }))).toBe(true)
    expect(validateTranslateSteps({ tables: [products] })).toBe(true)
  })

  test('leaves a table that does not exist to the run', () => {
    expect(validateTranslateSteps(appWith({ table: 'orders' }))).toBe(true)
  })

  test('refuses a step in an app with no languages', () => {
    expect(validateTranslateSteps(appWith({}, { languages: undefined }))).toBe(
      'Step "translateProduct" translates records, but the app declares no languages: add a languages block with at least two languages.'
    )
  })

  test('refuses a table with no translatable field', () => {
    expect(
      validateTranslateSteps(
        appWith(
          {},
          { tables: [{ name: 'products', fields: [{ name: 'sku', type: 'long-text' }] }] }
        )
      )
    ).toBe(
      'Step "translateProduct" translates table "products", which has no translatable field: mark a single-line-text or long-text field translatable: true.'
    )
  })

  test('refuses a field that is not translatable', () => {
    expect(validateTranslateSteps(appWith({ fields: ['name', 'sku'] }))).toBe(
      'Step "translateProduct" translates field "sku" of table "products", which is not translatable: mark it translatable: true, or remove it from fields.'
    )
  })

  test('refuses an undeclared language, and a language into itself', () => {
    expect(validateTranslateSteps(appWith({ to: ['de'] }))).toBe(
      'Step "translateProduct" translates into "de", which is not one of the app\'s languages (en, fr).'
    )
    expect(validateTranslateSteps(appWith({ from: 'de' }))).toBe(
      'Step "translateProduct" translates from "de", which is not one of the app\'s languages (en, fr).'
    )
    expect(validateTranslateSteps(appWith({ from: 'en', to: ['en', 'fr'] }))).toBe(
      'Step "translateProduct" translates from "en" into "en": remove en from to.'
    )
  })

  test('finds a step nested inside another step', () => {
    const nested = {
      languages: undefined,
      tables: [products],
      automations: [
        {
          name: 'branching',
          actions: [
            {
              name: 'branch',
              type: 'path',
              operator: 'branch',
              props: {
                paths: [
                  {
                    actions: [
                      {
                        name: 'inner',
                        type: 'ai',
                        operator: 'translate',
                        props: { table: 'products' },
                      },
                    ],
                  },
                ],
              },
            },
          ],
        },
      ],
    }
    expect(validateTranslateSteps(nested)).toContain('Step "inner"')
  })
})

const threeLanguages = {
  default: 'en',
  supported: [{ code: 'en' }, { code: 'fr' }, { code: 'de' }],
}

/** A translate step named `name`, of `props`. */
const step = (name: string, props: Readonly<Record<string, unknown>>) => ({
  name,
  type: 'ai',
  operator: 'translate',
  props: { table: 'products', record: '1', ...props },
})

/** An app whose automations are `[name, steps]` pairs, in that order. */
const appOf = (
  automations: ReadonlyArray<readonly [string, ReadonlyArray<object>]>,
  appLanguages: typeof languages = languages
) => ({
  languages: appLanguages,
  tables: [products],
  automations: automations.map(([name, actions]) => ({ name, actions })),
})

/** Two automations, each holding a step named "translateProduct" of its own props. */
const twoAutomations = (
  first: Readonly<Record<string, unknown>>,
  second: Readonly<Record<string, unknown>>,
  appLanguages: typeof languages = languages
) =>
  appOf(
    [
      ['translate-product', [step('translateProduct', first)]],
      ['polish-product', [step('translateProduct', second)]],
    ],
    appLanguages
  )

describe('two translate steps on one field and language', () => {
  test('refuses two sources into the same language', () => {
    expect(
      validateTranslateSteps(
        twoAutomations({ to: ['de'] }, { from: 'fr', to: ['de'] }, threeLanguages)
      )
    ).toBe(
      'Step "translateProduct" of automation "translate-product" and step "translateProduct" of automation "polish-product" both translate field "name" of table "products" into "de" from different languages ("en" and "fr"): translate it from one language, or translate other fields or languages.'
    )
  })

  test('accepts the same source in two automations', () => {
    expect(validateTranslateSteps(twoAutomations({}, {}))).toBe(true)
  })

  test('names one automation twice for two of its own steps', () => {
    expect(
      validateTranslateSteps(
        appOf(
          [
            [
              'translate-product',
              [step('first', { to: ['de'] }), step('second', { from: 'fr', to: ['de'] })],
            ],
          ],
          threeLanguages
        )
      )
    ).toBe(
      'Step "first" of automation "translate-product" and step "second" of automation "translate-product" both translate field "name" of table "products" into "de" from different languages ("en" and "fr"): translate it from one language, or translate other fields or languages.'
    )
  })

  test('refuses a source language the app does not declare', () => {
    expect(validateTranslateSteps(appWith({ from: 'de', to: ['fr'] }))).toBe(
      'Step "translateProduct" translates from "de", which is not one of the app\'s languages (en, fr).'
    )
  })
})
