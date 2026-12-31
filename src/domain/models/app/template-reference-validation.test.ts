/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  partialNamesIn,
  translationKeysIn,
  validateAssetTemplateReferences,
  validateTemplateReferences,
} from './template-reference-validation'

const config = (props: Record<string, unknown>, assets: unknown[] = []) => ({
  name: 'billing-app',
  assets,
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
    translations: { en: { 'invoice.title': 'Invoice' }, fr: { 'invoice.notice': 'Avis' } },
  },
  automations: [
    {
      name: 'mail-invoice',
      actions: [{ name: 'mail', type: 'email', operator: 'send', props }],
    },
  ],
})

describe('template references', () => {
  test('reads the partials and the translation keys a template names', () => {
    expect(
      partialNamesIn('{{> partials/a x}}{{#> layouts/b}}{{> @partial-block}}{{/layouts/b}}')
    ).toEqual(['partials/a', 'layouts/b'])
    expect(translationKeysIn(`{{t "a.b"}} {{t 'c'}}`)).toEqual(['a.b', 'c'])
  })

  test('refuses an inline template naming an undeclared partial, and accepts a declared one', () => {
    const props = { template: { inline: '{{> partials/footer}}' } }
    expect(validateTemplateReferences(config(props))).toEqual([
      'automation "mail-invoice": the template of step "mail" includes partial "partials/footer", which no partial asset declares',
    ])
    expect(validateTemplateReferences(config(props, [{ path: 'partials/footer.hbs' }]))).toEqual([])
  })

  test('refuses a key no language defines, naming the default language', () => {
    const issues = validateTemplateReferences(
      config({ template: { inline: '{{t "invoice.titel"}}{{t "invoice.notice"}}' } })
    )
    expect(issues).toEqual([
      'automation "mail-invoice": the template of step "mail" translates "invoice.titel", which languages.translations.en does not define',
    ])
  })

  test('refuses a literal locale naming no declared language, never a templated one', () => {
    expect(validateTemplateReferences(config({ locale: 'pt' }))[0]).toContain(
      'locale "pt" is not a declared language (en, fr)'
    )
    expect(validateTemplateReferences(config({ locale: '{{trigger.data.lang}}' }))).toEqual([])
  })

  test('leaves the BCP 47 locale of a date step alone', () => {
    const app = {
      ...config({}),
      automations: [
        {
          name: 'stamp',
          actions: [{ name: 'fmt', type: 'date', operator: 'format', props: { locale: 'fr-FR' } }],
        },
      ],
    }
    expect(validateTemplateReferences(app)).toEqual([])
  })

  test('checks an asset template once its text is known', () => {
    const issues = validateAssetTemplateReferences(
      config({ template: { asset: 'templates/a.html' } }),
      () => '{{> partials/missing}}'
    )
    expect(issues).toEqual([
      'template asset "templates/a.html" includes partial "partials/missing", which no partial asset declares',
    ])
  })
})
