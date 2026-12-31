/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { AppEncoded } from '@/domain/models/app'

/**
 * E2E Tests for template translations and the step locale
 *
 * User Story: US-AUTOMATIONS-TEMPLATING-TRANSLATIONS
 *
 * Every spec mails a templated message and reads it back from Mailpit: the
 * HTML part is the cheapest place to read what `{{t}}` printed, and an email
 * needs no engine. The refusals are read from `sovrium validate`.
 */

/** English by default, French, and German with French as the fallback language. */
const LANGUAGES = {
  default: 'en',
  fallback: 'fr',
  supported: [
    { code: 'en', locale: 'en-GB', label: 'English' },
    { code: 'fr', locale: 'fr-FR', label: 'Français' },
    { code: 'de', locale: 'de-DE', label: 'Deutsch' },
  ],
  translations: {
    en: { 'invoice.title': 'Invoice', 'invoice.due': 'Due on' },
    fr: { 'invoice.due': 'À régler le', 'invoice.notice': '<b>Facture</b> payable à réception' },
    de: {},
  },
}

/** One mail automation per `[name, extra props]`, over the same invoice template. */
const mailApp = (
  automations: readonly (readonly [string, Record<string, unknown>])[],
  template = '<h1>{{t "invoice.title"}} {{invoice.number}}</h1><p>{{t "invoice.due"}} {{invoice.due}}</p>'
): AppEncoded =>
  ({
    name: 'billing-app',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    languages: LANGUAGES,
    automations: automations.map(([name, props]) => ({
      name,
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'mail',
          type: 'email',
          operator: 'send',
          props: {
            to: '{{trigger.data.to}}',
            subject: 'Invoice',
            template: { inline: template },
            data: { invoice: '{{trigger.data.invoice}}' },
            ...props,
          },
        },
      ],
    })),
  }) as AppEncoded

const INVOICE = { number: 'INV-2026-042', due: '2026-11-15' }

/** A YAML config of one mail step with the given prop lines, for the validate specs. */
const mailConfig = (propsLines: readonly string[]): string =>
  [
    'name: billing-app',
    'languages:',
    '  default: en',
    '  supported:',
    '    - { code: en, locale: en-GB, label: English }',
    '    - { code: fr, locale: fr-FR, label: Français }',
    '  translations:',
    "    en: { 'invoice.title': Invoice }",
    "    fr: { 'invoice.title': Facture }",
    'automations:',
    '  - name: mail-invoice',
    '    trigger: { type: webhook, method: POST }',
    '    actions:',
    '      - name: mail',
    '        type: email',
    '        operator: send',
    '        props:',
    "          to: 'accounts@example.com'",
    "          subject: 'Invoice'",
    ...propsLines,
  ].join('\n')

test.describe('US-AUTOMATIONS-TEMPLATING-TRANSLATIONS: Template translations', () => {
  test(
    'APP-AUTOMATION-TEMPLATING-TRANSLATIONS-001: t prints the translation of the key in the locale of the step',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: An invoice email sent in French
      await startServerWithSchema(mailApp([['mail-fr', { locale: 'fr' }]]))
      await createAuthenticatedAdmin()
      const to = mailpit.email('compta')

      // WHEN: It is sent
      await request.post('/api/automations/mail-fr/webhook', { data: { to, invoice: INVOICE } })

      // THEN: The French translation was printed
      const html = (await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML
      expect(html).toContain('<p>À régler le 2026-11-15</p>')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-TRANSLATIONS-002: Without a locale, t prints the translation of the default language',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: The same email with no locale
      await startServerWithSchema(mailApp([['mail-default', {}]]))
      await createAuthenticatedAdmin()
      const to = mailpit.email('accounts')

      // WHEN: It is sent
      await request.post('/api/automations/mail-default/webhook', {
        data: { to, invoice: INVOICE },
      })

      // THEN: The default language (English) was printed
      const html = (await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML
      expect(html).toContain('<h1>Invoice INV-2026-042</h1>')
      expect(html).toContain('<p>Due on 2026-11-15</p>')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-TRANSLATIONS-003: A locale read from run data gives each recipient of an email their own language',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: One email whose locale comes from the customer record
      await startServerWithSchema(mailApp([['mail-invoice', { locale: '{{trigger.data.lang}}' }]]))
      await createAuthenticatedAdmin()
      const french = mailpit.email('dupont')
      const english = mailpit.email('smith')

      // WHEN: It is sent to a French and an English customer
      await request.post('/api/automations/mail-invoice/webhook', {
        data: { to: french, lang: 'fr', invoice: INVOICE },
      })
      await request.post('/api/automations/mail-invoice/webhook', {
        data: { to: english, lang: 'en', invoice: INVOICE },
      })

      // THEN: Each got their own language
      expect((await mailpit.waitForEmail((e) => e.To[0]?.Address === french)).HTML).toContain(
        'À régler le'
      )
      expect((await mailpit.waitForEmail((e) => e.To[0]?.Address === english)).HTML).toContain(
        'Due on'
      )
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-TRANSLATIONS-004: A key missing in the locale of the step falls back to the fallback language, then to the default language',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A German email — German defines no key, French (the fallback)
      // defines only the due line, English (the default) defines both
      await startServerWithSchema(mailApp([['mail-de', { locale: 'de' }]]))
      await createAuthenticatedAdmin()
      const to = mailpit.email('gmbh')

      // WHEN: It is sent
      await request.post('/api/automations/mail-de/webhook', { data: { to, invoice: INVOICE } })

      // THEN: The due line came from French, the title from English
      const html = (await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML
      expect(html).toContain('<p>À régler le 2026-11-15</p>')
      expect(html).toContain('<h1>Invoice INV-2026-042</h1>')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-TRANSLATIONS-005: The locale of the step also sets the month names formatDate prints',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A due date printed with its month name, in French and in English
      const template = '<p>{{formatDate invoice.due "D MMMM YYYY"}}</p>'
      await startServerWithSchema(
        mailApp(
          [
            ['mail-fr', { locale: 'fr' }],
            ['mail-en', {}],
          ],
          template
        )
      )
      await createAuthenticatedAdmin()
      const french = mailpit.email('compta')
      const english = mailpit.email('accounts')

      // WHEN: Both are sent
      await request.post('/api/automations/mail-fr/webhook', {
        data: { to: french, invoice: INVOICE },
      })
      await request.post('/api/automations/mail-en/webhook', {
        data: { to: english, invoice: INVOICE },
      })

      // THEN: The month name follows the locale
      expect((await mailpit.waitForEmail((e) => e.To[0]?.Address === french)).HTML).toContain(
        '<p>15 novembre 2026</p>'
      )
      expect((await mailpit.waitForEmail((e) => e.To[0]?.Address === english)).HTML).toContain(
        '<p>15 November 2026</p>'
      )
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-TRANSLATIONS-006: A templated locale that names no declared language renders in the default language',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: An email whose locale comes from data
      await startServerWithSchema(mailApp([['mail-invoice', { locale: '{{trigger.data.lang}}' }]]))
      await createAuthenticatedAdmin()
      const to = mailpit.email('lisboa')

      // WHEN: A customer's language is one the app does not speak
      const response = await request.post('/api/automations/mail-invoice/webhook', {
        data: { to, lang: 'pt', invoice: INVOICE },
      })

      // THEN: The message is still sent, in the default language
      expect(response.status()).toBe(200)
      expect((await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML).toContain(
        '<h1>Invoice INV-2026-042</h1>'
      )
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-TRANSLATIONS-007: A literal locale that names no declared language is refused by validate, naming the step and the declared languages',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: A step asking for Portuguese in an app speaking English and
      // French, and the same step asking for French (the control)
      const template = '          template: { inline: \'<h1>{{t "invoice.title"}}</h1>\' }'
      const refusedPath = await createTempConfigFile(
        mailConfig([template, '          locale: pt']),
        'yaml'
      )
      const acceptedPath = await createTempConfigFile(
        mailConfig([template, '          locale: fr']),
        'yaml'
      )
      try {
        // WHEN: Both are validated
        const refused = await captureCliCommand('validate', [refusedPath])
        const accepted = await captureCliCommand('validate', [acceptedPath])

        // THEN: The refusal names the step, the locale and the declared languages
        expect(refused.exitCode).not.toBe(0)
        const message = `${refused.stdout}\n${refused.stderr}`
        expect(message).toContain('mail-invoice')
        expect(message).toContain('locale "pt" is not a declared language (en, fr)')
        expect(accepted.exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(refusedPath)
        await cleanupTempConfigFile(acceptedPath)
      }
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-TRANSLATIONS-008: An asset or inline template translating a key the default language lacks is refused by validate, naming the key',
    { tag: ['@spec', '@domain:automations'] },
    async () => {
      // GIVEN: An inline template with a misspelt key, and the correct one
      const misspelt = await createTempConfigFile(
        mailConfig(['          template: { inline: \'<h1>{{t "invoice.titel"}}</h1>\' }']),
        'yaml'
      )
      const correct = await createTempConfigFile(
        mailConfig(['          template: { inline: \'<h1>{{t "invoice.title"}}</h1>\' }']),
        'yaml'
      )
      try {
        // WHEN: Both are validated
        const refused = await captureCliCommand('validate', [misspelt])
        const accepted = await captureCliCommand('validate', [correct])

        // THEN: The misspelt key is named, and the default language it is missing from
        expect(refused.exitCode).not.toBe(0)
        expect(`${refused.stdout}\n${refused.stderr}`).toContain(
          'translates "invoice.titel", which languages.translations.en does not define'
        )
        expect(accepted.exitCode).toBe(0)
      } finally {
        await cleanupTempConfigFile(misspelt)
        await cleanupTempConfigFile(correct)
      }
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-TRANSLATIONS-009: A translation holding markup is printed as text in an HTML template',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: A French notice whose translation carries a bold tag
      await startServerWithSchema(
        mailApp([['mail-fr', { locale: 'fr' }]], '<p>{{t "invoice.notice"}}</p>')
      )
      await createAuthenticatedAdmin()
      const to = mailpit.email('compta')

      // WHEN: It is sent
      await request.post('/api/automations/mail-fr/webhook', { data: { to, invoice: INVOICE } })

      // THEN: The tag is printed as text, like any value
      const html = (await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML
      expect(html).toContain('&lt;b&gt;Facture&lt;/b&gt; payable à réception')
      expect(html).not.toContain('<b>Facture</b>')
    }
  )

  test(
    'APP-AUTOMATION-TEMPLATING-TRANSLATIONS-REGRESSION: A developer issues the same invoice template in English and French and mails each customer in their own language',
    { tag: '@regression' },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: The invoice email in every locale configuration
      await startServerWithSchema(
        mailApp(
          [
            ['mail-fr', { locale: 'fr' }],
            ['mail-default', {}],
            ['mail-by-customer', { locale: '{{trigger.data.lang}}' }],
            ['mail-de', { locale: 'de' }],
          ],
          '<h1>{{t "invoice.title"}} {{invoice.number}}</h1><p>{{t "invoice.due"}} {{formatDate invoice.due "D MMMM YYYY"}}</p><p>{{t "invoice.notice"}}</p>'
        )
      )
      await createAuthenticatedAdmin()
      const send = async (automation: string, data: Record<string, unknown>) => {
        const to = mailpit.email(`${automation}-${String(data.lang ?? 'none')}`)
        await request.post(`/api/automations/${automation}/webhook`, {
          data: { to, invoice: INVOICE, ...data },
        })
        return (await mailpit.waitForEmail((e) => e.To[0]?.Address === to)).HTML
      }

      await test.step('APP-AUTOMATION-TEMPLATING-TRANSLATIONS-001: t prints the translation of the key in the locale of the step', async () => {
        expect(await send('mail-fr', {})).toContain('À régler le')
      })

      await test.step('APP-AUTOMATION-TEMPLATING-TRANSLATIONS-002: Without a locale, t prints the translation of the default language', async () => {
        expect(await send('mail-default', {})).toContain('<h1>Invoice INV-2026-042</h1>')
      })

      await test.step('APP-AUTOMATION-TEMPLATING-TRANSLATIONS-003: A locale read from run data gives each recipient of an email their own language', async () => {
        expect(await send('mail-by-customer', { lang: 'fr' })).toContain('À régler le')
        expect(await send('mail-by-customer', { lang: 'en' })).toContain('Due on')
      })

      await test.step('APP-AUTOMATION-TEMPLATING-TRANSLATIONS-004: A key missing in the locale of the step falls back to the fallback language, then to the default language', async () => {
        const html = await send('mail-de', {})
        expect(html).toContain('À régler le')
        expect(html).toContain('<h1>Invoice INV-2026-042</h1>')
      })

      await test.step('APP-AUTOMATION-TEMPLATING-TRANSLATIONS-005: The locale of the step also sets the month names formatDate prints', async () => {
        expect(await send('mail-fr', { lang: 'fr-date' })).toContain('15 novembre 2026')
      })

      await test.step('APP-AUTOMATION-TEMPLATING-TRANSLATIONS-006: A templated locale that names no declared language renders in the default language', async () => {
        expect(await send('mail-by-customer', { lang: 'pt' })).toContain(
          '<h1>Invoice INV-2026-042</h1>'
        )
      })

      await test.step('APP-AUTOMATION-TEMPLATING-TRANSLATIONS-007: A literal locale that names no declared language is refused by validate, naming the step and the declared languages', async () => {
        const path = await createTempConfigFile(
          mailConfig(["          template: { inline: '<h1>x</h1>' }", '          locale: pt']),
          'yaml'
        )
        try {
          const refused = await captureCliCommand('validate', [path])
          expect(`${refused.stdout}\n${refused.stderr}`).toContain(
            'locale "pt" is not a declared language'
          )
        } finally {
          await cleanupTempConfigFile(path)
        }
      })

      await test.step('APP-AUTOMATION-TEMPLATING-TRANSLATIONS-008: An asset or inline template translating a key the default language lacks is refused by validate, naming the key', async () => {
        const path = await createTempConfigFile(
          mailConfig(['          template: { inline: \'<h1>{{t "invoice.titel"}}</h1>\' }']),
          'yaml'
        )
        try {
          const refused = await captureCliCommand('validate', [path])
          expect(`${refused.stdout}\n${refused.stderr}`).toContain('translates "invoice.titel"')
        } finally {
          await cleanupTempConfigFile(path)
        }
      })

      await test.step('APP-AUTOMATION-TEMPLATING-TRANSLATIONS-009: A translation holding markup is printed as text in an HTML template', async () => {
        expect(await send('mail-fr', { lang: 'fr-notice' })).toContain('&lt;b&gt;Facture&lt;/b&gt;')
      })
    }
  )
})
