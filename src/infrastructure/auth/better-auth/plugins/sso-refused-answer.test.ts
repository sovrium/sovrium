/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError } from 'better-auth/api'
import { describe, expect, test } from 'bun:test'
import {
  holdSamlErrorAddress,
  isSignOnEnd,
  normaliseRefusedSignOn,
  normalisedRefusal,
  refusalCodeOf,
} from './sso-refused-answer'

const ONE_ANSWER =
  '/sign-in-failed?error=account+not+linked&error_description=This+sign-in+could+not+be+completed'

describe('one answer for a refused sign-on', () => {
  test('every account refusal lands with the same error and description', () => {
    expect(normalisedRefusal('/sign-in-failed?error=account+not+linked')).toBe(ONE_ANSWER)
    expect(normalisedRefusal('/sign-in-failed?error=signup_disabled&error_description=x')).toBe(
      ONE_ANSWER
    )
    expect(normalisedRefusal('/sign-in-failed?error=unable_to_create_session')).toBe(ONE_ANSWER)
  })

  test('a refusal sent to the return address is moved to the error address', () => {
    expect(normalisedRefusal('/welcome?error=account_not_linked', '/sign-in-failed')).toBe(
      ONE_ANSWER
    )
  })

  test('a protocol failure, or an address with no error, keeps its words', () => {
    expect(normalisedRefusal('/sign-in-failed?error=invalid_state')).toBeUndefined()
    expect(normalisedRefusal('/sign-in-failed?error=access_denied')).toBeUndefined()
    expect(normalisedRefusal('/welcome')).toBeUndefined()
  })

  test('the refusal code is read as the location writes it', () => {
    expect(refusalCodeOf('/sign-in-failed?error=signup_disabled')).toBe('signup_disabled')
    expect(refusalCodeOf('/sign-in-failed?error=invalid_state')).toBeUndefined()
    expect(refusalCodeOf('/welcome')).toBeUndefined()
  })

  test('only the OIDC callback and the SAML assertion consumers end a sign-on', () => {
    expect(isSignOnEnd('/sso/callback/okta')).toBe(true)
    expect(isSignOnEnd('/sso/saml2/sp/acs/studio')).toBe(true)
    expect(isSignOnEnd('/sso/saml2/callback/studio')).toBe(true)
    expect(isSignOnEnd('/sign-in/sso')).toBe(false)
    expect(isSignOnEnd(undefined)).toBe(false)
  })
})

describe('the hooks of the sign-on ends', () => {
  test('a SAML refusal is moved to the error address its relay state holds', async () => {
    const body = { RelayState: 'state-1' }
    await holdSamlErrorAddress({
      path: '/sso/saml2/sp/acs/studio',
      body,
      context: {
        internalAdapter: {
          findVerificationValue: async (identifier) =>
            identifier === 'auth-state:state-1'
              ? { value: JSON.stringify({ errorURL: '/sign-in-failed' }) }
              : null,
        },
      },
    })
    const headers = new Headers({ location: '/welcome?error=account_not_linked' })
    const returned = new APIError('FOUND', undefined, headers)
    await normaliseRefusedSignOn({
      path: '/sso/saml2/sp/acs/studio',
      body,
      context: { returned, responseHeaders: new Headers(headers) },
    })
    expect(headers.get('location')).toBe(ONE_ANSWER)
  })

  test('a sign-on that succeeded is left alone, and nothing is logged', async () => {
    const headers = new Headers({ location: '/welcome' })
    const logged: unknown[] = []
    await normaliseRefusedSignOn(
      {
        path: '/sso/callback/okta',
        context: { returned: new APIError('FOUND', undefined, headers) },
      },
      (message, attributes) => logged.push({ message, attributes })
    )
    expect(headers.get('location')).toBe('/welcome')
    expect(logged).toEqual([])
  })

  test('a rewritten refusal logs its original code and provider once, never the address', async () => {
    const headers = new Headers({
      location: '/sign-in-failed?error=unable_to_create_session&email=lea%40atelier.example',
    })
    const logged: Array<{ readonly message: string; readonly attributes: unknown }> = []
    await normaliseRefusedSignOn(
      {
        path: '/sso/callback/okta',
        context: { returned: new APIError('FOUND', undefined, headers) },
      },
      (message, attributes) => logged.push({ message, attributes })
    )
    expect(logged).toEqual([
      {
        message: '[auth] single sign-on refused',
        attributes: { providerId: 'okta', refusal: 'unable_to_create_session' },
      },
    ])
    expect(JSON.stringify(logged)).not.toContain('atelier')
  })

  test('a protocol failure keeps its words and logs nothing here', async () => {
    const headers = new Headers({ location: '/sign-in-failed?error=invalid_state' })
    const logged: unknown[] = []
    await normaliseRefusedSignOn(
      {
        path: '/sso/saml2/sp/acs/studio',
        context: { returned: new APIError('FOUND', undefined, headers) },
      },
      (message) => logged.push(message)
    )
    expect(headers.get('location')).toBe('/sign-in-failed?error=invalid_state')
    expect(logged).toEqual([])
  })
})
