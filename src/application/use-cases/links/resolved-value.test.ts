/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { ensureDestinationWellFormed, ensureSlugWellFormed } from './resolved-value'

/** The refusal reason, or `undefined` when the value was accepted. */
const refusal = (program: Effect.Effect<void, { readonly reason: string }>): string | undefined => {
  const result = Effect.runSync(program.pipe(Effect.result))
  return result._tag === 'Failure' ? result.failure.reason : undefined
}

describe('ensureSlugWellFormed', () => {
  test('accepts a plain slug', () => {
    expect(refusal(ensureSlugWellFormed('spring-promo'))).toBeUndefined()
  })

  test('accepts underscore separators and digits', () => {
    expect(refusal(ensureSlugWellFormed('q3_report_2026'))).toBeUndefined()
  })

  test('refuses an UPPERCASE slug', () => {
    // The resolver lowercases the incoming token, so `MyLink` would resolve at a
    // DIFFERENT address than the one a workflow just emailed out.
    expect(refusal(ensureSlugWellFormed('MyLink'))).toContain('lowercase alphanumeric')
  })

  test('refuses a slug containing a dot', () => {
    // No slug may contain `.` — that is what makes the `.svg` QR suffix an exact
    // discriminator in the `/l/:token` handler.
    expect(refusal(ensureSlugWellFormed('report.svg'))).toContain('lowercase alphanumeric')
  })

  test('refuses a slug containing a slash', () => {
    expect(refusal(ensureSlugWellFormed('a/b'))).toContain('lowercase alphanumeric')
  })

  test('refuses an unresolved template', () => {
    // The archetypal automation slug BEFORE interpolation. Reaching this guard
    // with braces still in it means the run loop did not resolve the prop.
    expect(refusal(ensureSlugWellFormed('product-{{trigger.record.handle}}'))).toContain(
      'lowercase alphanumeric'
    )
  })

  test('refuses an empty slug', () => {
    expect(refusal(ensureSlugWellFormed(''))).toContain('lowercase alphanumeric')
  })

  test('refuses leading, trailing and doubled separators', () => {
    expect(refusal(ensureSlugWellFormed('-lead'))).toBeDefined()
    expect(refusal(ensureSlugWellFormed('trail-'))).toBeDefined()
    expect(refusal(ensureSlugWellFormed('a--b'))).toBeDefined()
  })

  test('refuses a slug past the stored column bound, naming the length', () => {
    // A distinct message from the charset one: a 65-character slug is perfectly
    // well-formed and simply will not fit, which is a different fix.
    const reason = refusal(ensureSlugWellFormed('a'.repeat(65)))
    expect(reason).toContain('65 characters')
    expect(reason).toContain('maximum is 64')
  })

  test('accepts a slug exactly at the bound', () => {
    expect(refusal(ensureSlugWellFormed('a'.repeat(64)))).toBeUndefined()
  })
})

describe('ensureDestinationWellFormed', () => {
  test('accepts an absolute https URL', () => {
    expect(refusal(ensureDestinationWellFormed('s', 'https://example.com/p'))).toBeUndefined()
  })

  test('accepts a root-relative path', () => {
    expect(refusal(ensureDestinationWellFormed('s', '/pricing'))).toBeUndefined()
  })

  test('accepts an absent destination', () => {
    // A sparse update that does not mention the destination is not changing it.
    expect(refusal(ensureDestinationWellFormed('s', undefined))).toBeUndefined()
  })

  test('refuses a javascript: destination', () => {
    // A link created over the API is held to the rule a declared one is: this
    // guard refuses it on BOTH write paths.
    expect(refusal(ensureDestinationWellFormed('s', 'javascript:alert(1)'))).toContain(
      'root-relative path'
    )
  })

  test('refuses a data: destination', () => {
    expect(refusal(ensureDestinationWellFormed('s', 'data:text/html,<script>'))).toBeDefined()
  })

  test('refuses a protocol-relative destination', () => {
    // `//evil.example.com` reads as a local path and silently leaves the origin.
    expect(refusal(ensureDestinationWellFormed('s', '//evil.example.com'))).toBeDefined()
  })

  test('refuses a bare host with no scheme', () => {
    expect(refusal(ensureDestinationWellFormed('s', 'example.com/p'))).toBeDefined()
  })

  test('refuses an unresolved template', () => {
    expect(refusal(ensureDestinationWellFormed('s', '{{trigger.record.website}}'))).toBeDefined()
  })

  test('refuses an empty destination', () => {
    expect(refusal(ensureDestinationWellFormed('s', ''))).toBeDefined()
  })
})

describe('a path destination a browser sends to another site', () => {
  test('is refused, naming the https:// form', () => {
    const reason = refusal(ensureDestinationWellFormed('s', '/\\evil.example/pricing'))
    expect(reason).toContain('https://')
    expect(refusal(ensureDestinationWellFormed('s', '/pricing#plans'))).toBeUndefined()
  })
})
