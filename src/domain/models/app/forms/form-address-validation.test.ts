/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '../app'
import {
  FORM_ADDRESS_PATTERN,
  formAddressMessage,
  isFormAddress,
  validateTranslatedFormAddresses,
} from './form-address-validation'

/**
 * The budget a separation-sized run must meet, in milliseconds. The input is
 * sized so code of the wrong cost would take over ten seconds while the correct
 * code takes a few milliseconds alone, so a second tells the two apart with
 * load headroom.
 */
const SEPARATION_BUDGET_MS = 1000

/** One run of `work`, timed. */
const timedRun = <A>(work: () => A): { readonly value: A; readonly ms: number } => {
  const started = performance.now()
  const value = work()
  return { value, ms: performance.now() - started }
}

/**
 * The fastest of up to three timed runs, stopping at the first within the
 * budget (code that met it once has the right cost) or past ten times it (no
 * load explains that; only the wrong cost does).
 */
const fastestRun = <A>(
  work: () => A,
  attemptsLeft = 3
): { readonly value: A; readonly ms: number } => {
  const run = timedRun(work)
  if (attemptsLeft <= 1 || run.ms <= SEPARATION_BUDGET_MS || run.ms > SEPARATION_BUDGET_MS * 10) {
    return run
  }
  const next = fastestRun(work, attemptsLeft - 1)
  return next.ms < run.ms ? next : run
}

const ACCEPTED: ReadonlyArray<string> = [
  // http(s), any case
  'https://thanks.example.org/merci',
  'http://example.org',
  'HTTPS://EXAMPLE.ORG/x',
  'HtTp://example.org',
  'https://partners.example.org/merci?ref=$submission.id',
  'https://$record.domain/x',
  // paths on this site
  '/',
  '/thanks',
  '/sign-in',
  '/thanks?id=$submission.id',
  '/done?email=$record.email',
  '/support/tickets/$record.id',
  'thanks',
  './thanks',
  '../thanks',
  'thanks/next?x=1',
  '?sent=1',
  '?',
  '#done',
  // a `$t:` key (checked per language elsewhere)
  '$t:thanksPage',
  '$t:forms.contact.thanks',
  // an escaped variable is text
  '/done?note=\\$record.name',
  'go-\\$record.name',
  // a percent-encoded colon names no scheme: the browser resolves it on this site
  'javascript%3Aalert(document.cookie)',
]

const REFUSED: ReadonlyArray<string> = [
  '',
  // scripts and other schemes, however spelled
  'javascript:alert(document.cookie)',
  'JaVaScRiPt:alert(document.cookie)',
  '  javascript:alert(document.cookie)',
  '\tjavascript:alert(1)',
  'java\tscript:alert(document.cookie)',
  'java\nscript:alert(1)',
  '\u0001javascript:alert(document.cookie)',
  'javascript\u0000:alert(1)',
  '\u007fjavascript:alert(1)',
  ' javascript:alert(1)',
  ' javascript:alert(1)',
  'data:text/html,<script>alert(document.cookie)</script>',
  'vbscript:msgbox(document.cookie)',
  'file:///etc/passwd',
  'ftp://example.org/file',
  'mailto:hello@example.org',
  'tel:+33199000000',
  // http(s) not spelled out, or with nothing after it
  'https://',
  'https:/example.org',
  'https:example.org',
  'httpx://example.org',
  // leaving the site without naming a scheme
  '//thanks.example.org/merci',
  '/\\thanks.example.org/merci',
  '\\\\thanks.example.org',
  '\\thanks',
  // a variable may not supply the scheme
  '$record.website',
  '$submission.id',
  '$anything.else',
  'go-$record.x',
  '$t:',
  // whitespace anywhere
  '/thanks page',
  '/thanks ',
  // Unicode whitespace counts too
  '/thanks\u00a0page',
  '/thanks\u2028page',
  '\ufeffjavascript:alert(1)',
  '/thanks\ufeff',
]

const languages = (fr: string) => ({
  translations: { en: { thanksPage: '/en/thanks' }, fr: { thanksPage: fr } },
})

const app = (onSuccess: unknown) => ({
  name: 'form-address-app',
  tables: [
    {
      id: 1,
      name: 'leads',
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'contact',
      title: 'Contact',
      submitTo: { table: 'leads' },
      fields: [{ kind: 'table-field', column: 'name', required: true }],
      onSuccess,
    },
  ],
})

describe('isFormAddress', () => {
  test.each(ACCEPTED.map((a) => [a]))('accepts %p', (address) => {
    expect(isFormAddress(address)).toBe(true)
  })

  test.each(REFUSED.map((a) => [a]))('refuses %p', (address) => {
    expect(isFormAddress(address)).toBe(false)
  })

  test('answers in linear time on a 200 KB adversarial address', () => {
    // A pattern that backtracks on these shapes is quadratic in their 200,000
    // characters, tens of billions of steps and far past ten seconds; the
    // published one reads each in a few milliseconds.
    const adversarial = [
      'a'.repeat(200_000) + ':',
      '/'.repeat(200_000) + ' ',
      'a/'.repeat(100_000) + '\u0000',
    ]
    const { value, ms } = fastestRun(() => adversarial.map(isFormAddress))
    expect(value).toEqual([false, false, false])
    expect(ms).toBeLessThan(SEPARATION_BUDGET_MS)
  })

  test('the published pattern is the same predicate', () => {
    const published = new RegExp(FORM_ADDRESS_PATTERN.source)
    expect([...ACCEPTED, ...REFUSED].filter((a) => published.test(a) !== isFormAddress(a))).toEqual(
      []
    )
  })
})

describe('formAddressMessage', () => {
  test('names what an address may be and quotes the value', () => {
    const message = formAddressMessage('javascript:alert(document.cookie)')
    expect(message).toContain('http:// or https://')
    expect(message).toContain('a path on this site')
    expect(message).toContain('"javascript:alert(document.cookie)"')
  })

  test('shows the https spelling of a protocol-relative address', () => {
    expect(formAddressMessage('//thanks.example.org/merci')).toContain(
      '"https://thanks.example.org/merci"'
    )
    expect(formAddressMessage('/\\thanks.example.org/merci')).toContain(
      '"https://thanks.example.org/merci"'
    )
  })

  test('explains that a variable cannot open an address', () => {
    expect(formAddressMessage('$record.website')).toContain('never its start')
    expect(formAddressMessage('go-$record.x')).toContain('never its start')
  })

  test('escapes a control character in the quoted value', () => {
    expect(formAddressMessage('java\tscript:x')).toContain('"java\\tscript:x"')
  })
})

describe('validateTranslatedFormAddresses', () => {
  test('refuses the first bad translation, naming the key, language and value', () => {
    const error = validateTranslatedFormAddresses({
      languages: languages('javascript:alert(1)'),
      forms: [{ onSuccess: { type: 'redirect', url: '$t:thanksPage' } }],
    } as never)
    expect(error).toContain('forms[0].onSuccess.url')
    expect(error).toContain('"fr"')
    expect(error).toContain('$t:thanksPage')
    expect(error).toContain('"javascript:alert(1)"')
  })

  test('accepts a key translated to paths in every language', () => {
    expect(
      validateTranslatedFormAddresses({
        languages: languages('/fr/merci'),
        forms: [{ onSuccess: { type: 'redirect', url: '$t:thanksPage' } }],
      } as never)
    ).toBeUndefined()
  })

  test('reaches every address field a form or an action response carries', () => {
    const bad = languages('data:text/html,x')
    const cases: ReadonlyArray<readonly [unknown, string]> = [
      [
        { forms: [{ onSuccess: { type: 'successPage', buttonHref: '$t:thanksPage' } }] },
        'forms[0].onSuccess.buttonHref',
      ],
      [
        {
          forms: [
            {
              onSuccess: {
                type: 'successPage',
                actions: [{ action: 'navigate', url: '$t:thanksPage' }],
              },
            },
          ],
        },
        'forms[0].onSuccess.actions[0].url',
      ],
      [
        {
          forms: [{ availability: { closedPage: { cta: { label: 'x', href: '$t:thanksPage' } } } }],
        },
        'forms[0].availability.closedPage.cta.href',
      ],
      [
        { pages: [{ components: [{ action: { onSuccess: { navigate: '$t:thanksPage' } } }] }] },
        'pages[0].components[0].action.onSuccess.navigate',
      ],
      [
        { pages: [{ components: [{ action: { onError: { redirect: '$t:thanksPage' } } }] }] },
        'pages[0].components[0].action.onError.redirect',
      ],
    ]
    cases.forEach(([app, path]) => {
      const error = validateTranslatedFormAddresses({
        ...(app as object),
        languages: bad,
      } as never)
      expect(error).toContain(path)
    })
  })

  test('ignores a url that is not a redirect, and a key missing in a language', () => {
    expect(
      validateTranslatedFormAddresses({
        languages: { translations: { en: { other: 'javascript:x' } } },
        forms: [{ onSuccess: { type: 'toast', url: '$t:other' } }],
        pages: [{ components: [{ action: { onSuccess: { navigate: '$t:missing' } } }] }],
      } as never)
    ).toBeUndefined()
  })
})

describe('AppSchema refuses a form address', () => {
  const decode = Schema.decodeUnknownResult(AppSchema)
  test('a script redirect is refused and a path is accepted', () => {
    expect(decode(app({ type: 'redirect', url: 'javascript:alert(1)' }))._tag).toBe('Failure')
    expect(decode(app({ type: 'redirect', url: '/thanks' }))._tag).toBe('Success')
  })
})
