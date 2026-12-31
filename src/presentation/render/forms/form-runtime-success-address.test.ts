/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { successRedirectAddress } from '@/domain/models/app/forms/form-redirect-address-service'
import { FORM_RUNTIME_SUCCESS_ADDRESS_SCRIPT } from './form-runtime-success-address'

const PAGE = { pathname: '/forms/sign-up', search: '' }

/** The runtime's `successAddress`, on the form page. */
const browserAddress = new Function(
  'location',
  `${FORM_RUNTIME_SUCCESS_ADDRESS_SCRIPT}; return successAddress`
)(PAGE) as (written: string, filled: string) => string

/** [written, filled] pairs: every shape an author may write, and every way an answer may go. */
const CASES: readonly (readonly [string, string])[] = [
  ['https://partner.example$form.team/thanks', 'https://partner.example.elsewhere.example/thanks'],
  ['https://partner.example$form.team/thanks', 'https://partner.examplekiln/thanks'],
  ['https://partner.example/thanks/$form.team', 'https://partner.example/thanks/kiln-crew'],
  ['https://partner.example/t?for=$form.email', 'https://partner.example/t?for=lea%40example.org'],
  ['https://partner.example/thanks', 'https://a:b@partner.example/thanks'],
  ['https://partner.example/thanks', 'https://partner.example:8443/thanks'],
  ['http://partner.example/thanks', 'http://partner.example/thanks'],
  ['/thanks/$form.team', '/thanks/kiln-crew'],
  ['/thanks/$form.team', '/thanks/a%2F%2Fb.example'],
  ['/$form.a/x', '//elsewhere.example/x'],
  ['/$form.a/x', '/\\elsewhere.example/x'],
  ['/thanks', '/./%2Fthanks'],
  ['thanks', 'thanks'],
  ['?sent=1', '?sent=1'],
  ['#done', '#done'],
  ['/thanks?to=$form.email', '/thanks?to=lea%40example.org'],
  // A success-page button that navigates fills its address the same way.
  ['https://partner.example/teams/$form.team', 'https://partner.example/teams/kiln-crew'],
  ['https://partner.example$form.team/home', 'https://partner.example.attacker.example/home'],
]

describe('the browser success address agrees with the domain rule', () => {
  test.each(CASES)('%s filled as %s', (written, filled) => {
    expect(browserAddress(written, filled)).toBe(
      successRedirectAddress(written, filled, PAGE.pathname)
    )
  })

  test('an answer against the host never leaves the written site', () => {
    expect(
      browserAddress(
        'https://partner.example$form.team/thanks',
        'https://partner.example.elsewhere.example/thanks'
      )
    ).toBe('/')
  })
})
