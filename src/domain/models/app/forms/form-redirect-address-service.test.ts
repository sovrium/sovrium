/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  quotesAnswerInHost,
  successRedirectAddress,
  writtenSiteOf,
} from './form-redirect-address-service'

const PAGE = '/forms/sign-up'

describe('successRedirectAddress', () => {
  test('an absolute address with an answer against its host goes to the home page', () => {
    expect(
      successRedirectAddress(
        'https://partner.example$form.team/thanks',
        'https://partner.example.elsewhere.example/thanks',
        PAGE
      )
    ).toBe('/')
  })

  test('a path quoting an answer that holds a slash stays an encoded path on this site', () => {
    expect(successRedirectAddress('/thanks/$form.team', '/thanks/a%2F%2Fb.example', PAGE)).toBe(
      '/thanks/a%2F%2Fb.example'
    )
  })

  test('an absolute address quoting answers in its path and query keeps its site', () => {
    expect(
      successRedirectAddress(
        'https://partner.example/thanks/$form.team?for=$form.email',
        'https://partner.example/thanks/kiln-crew?for=lea%40example.org',
        PAGE
      )
    ).toBe('https://partner.example/thanks/kiln-crew?for=lea%40example.org')
  })

  test('an address naming credentials, or another port, goes to the home page', () => {
    const written = 'https://partner.example/thanks'
    expect(successRedirectAddress(written, 'https://a:b@partner.example/thanks', PAGE)).toBe('/')
    expect(successRedirectAddress(written, 'https://partner.example:8443/thanks', PAGE)).toBe('/')
  })

  test('a relative address resolves against the form page, on this site', () => {
    expect(successRedirectAddress('thanks', 'thanks', PAGE)).toBe('/forms/thanks')
    expect(successRedirectAddress('?sent=1', '?sent=1', PAGE)).toBe('/forms/sign-up?sent=1')
    expect(successRedirectAddress('/$form.a/x', '//elsewhere.example/x', PAGE)).toBe('/')
  })
})

describe('the site an address was written for', () => {
  test('is read before any answer, and none when an answer sits in the host', () => {
    expect(writtenSiteOf('https://partner.example:8443/a?b=$form.c')).toBe(
      'https://partner.example:8443'
    )
    expect(writtenSiteOf('https://partner.example$form.team/thanks')).toBeUndefined()
    expect(writtenSiteOf('/thanks')).toBeUndefined()
  })

  test('an answer before the first slash after the host is noticed, one after it is not', () => {
    expect(quotesAnswerInHost('https://partner.example$form.team/thanks')).toBe(true)
    expect(quotesAnswerInHost('https://partner.example/$form.team')).toBe(false)
    expect(quotesAnswerInHost('/thanks/$form.team')).toBe(false)
  })
})
