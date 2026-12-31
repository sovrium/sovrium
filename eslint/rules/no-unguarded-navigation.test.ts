/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import rule, { hasSameOriginPrefix } from './no-unguarded-navigation'

/**
 * Behavioural contract for `sovrium/no-unguarded-navigation`.
 *
 * The four negative controls are sinks that go through the canonical check —
 * `client.ts`, `auth-form-submit.ts` and both branches of
 * `crud-form-island/submit-pipeline.ts`. The rule must stay silent on them.
 *
 * The config carries an explicit `files` glob because flat config matches only
 * JavaScript extensions by default; without it a `.ts`/`.tsx` filename lints
 * NOTHING and every assertion of silence passes vacuously.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.{js,ts,tsx}'],
    plugins: { sovrium: { rules: { 'no-unguarded-navigation': rule } } },
    rules: { 'sovrium/no-unguarded-navigation': 'error' },
  },
] as unknown as Linter.Config[]

const lint = (source: string): readonly Linter.LintMessage[] => {
  const messages = linter.verify(source, config, 't.js')
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages
}

const idsOf = (source: string): readonly string[] => lint(source).map((m) => m.messageId ?? '?')

describe('unguarded navigation sinks', () => {
  test('flags location.assign on a DOM-derived value', () => {
    expect(idsOf('function f(el) { window.location.assign(el.getAttribute("data-nav")) }')).toEqual(
      ['unguardedNavigation']
    )
  })

  test('flags an identifier with no proof — action-executor.ts:306', () => {
    expect(
      idsOf(
        'function f(action, record) { const url = substituteRecord(action.url, record); window.location.assign(url) }'
      )
    ).toEqual(['unguardedNavigation'])
  })

  test('flags location.href assignment — client.ts:122', () => {
    expect(idsOf('function f(url) { window.location.href = url.toString() }')).toEqual([
      'unguardedNavigation',
    ])
  })

  test('flags location.replace', () => {
    expect(idsOf('function f(p) { location.replace(p) }')).toEqual(['unguardedNavigation'])
  })

  test('flags globalThis and document hosts, not only window', () => {
    expect(idsOf('function f(p) { globalThis.location.assign(p) }')).toEqual([
      'unguardedNavigation',
    ])
    expect(idsOf('function f(p) { document.location.assign(p) }')).toEqual(['unguardedNavigation'])
  })

  test('flags replacing the whole location object', () => {
    expect(idsOf('function f(p) { window.location = p }')).toEqual(['unguardedNavigation'])
  })

  test('flags a template whose ORIGIN is decided by a variable — export-controls.ts:62', () => {
    const source =
      'function f(endpoint, sep) { window.location.href = `' + '${endpoint}${sep}' + 'format=csv` }'
    expect(idsOf(source)).toEqual(['unguardedNavigation'])
  })
})

describe('negative controls — the four sinks that already got it right', () => {
  test('the projection shape used by client.ts:294', () => {
    const source = [
      'function f(navigate) {',
      '  const target = toSafeRedirectPath(navigate)',
      '  if (target !== undefined) { window.location.assign(target) }',
      '}',
    ].join('\n')
    expect(idsOf(source)).toEqual([])
  })

  test('the projection shape survives a setTimeout — auth-form-submit.ts:169', () => {
    // The sink is inside a callback, so an ancestor-only guard walk would miss
    // it. Resolution goes through the initializer instead, which does not care
    // how deeply the navigation is nested.
    const source = [
      'function f(ctx) {',
      '  const target = toSafeRedirectPath(ctx.redirectUrl)',
      '  if (target !== undefined) {',
      '    setTimeout(() => globalThis.location.assign(target), 500)',
      '  }',
      '}',
    ].join('\n')
    expect(idsOf(source)).toEqual([])
  })

  test('the predicate shape — the server-side c.redirect idiom', () => {
    const source = [
      'function f(path) {',
      '  if (isSafeRedirectPath(path)) { window.location.assign(path) }',
      '}',
    ].join('\n')
    expect(idsOf(source)).toEqual([])
  })

  test('the projection called inline', () => {
    expect(idsOf('function f(p) { window.location.assign(toSafeRedirectPath(p)) }')).toEqual([])
  })

  test('a hard-coded literal destination', () => {
    expect(idsOf('window.location.assign("/dashboard")')).toEqual([])
  })

  test('a template with no interpolation', () => {
    expect(idsOf('window.location.href = `/login`')).toEqual([])
  })

  test('a template whose fixed prefix pins the origin — export-controls.ts:133', () => {
    const source =
      'function f(table) { window.location.href = `/api/tables/' + '${table}' + '/export` }'
    expect(idsOf(source)).toEqual([])
  })

  test('a non-location assign is not a navigation sink', () => {
    expect(idsOf('function f(p) { Object.assign(p, {}) }')).toEqual([])
    expect(idsOf('function f(p, o) { o.href = p }')).toEqual([])
  })

  test('a `let` rebound after the projection is NOT trusted', () => {
    const source = [
      'function f(a, b) {',
      '  let target = toSafeRedirectPath(a)',
      '  target = b',
      '  window.location.assign(target)',
      '}',
    ].join('\n')
    expect(idsOf(source)).toEqual(['unguardedNavigation'])
  })
})

describe('the canonical asset-URL check — an external http(s) destination', () => {
  test('toSafeAssetUrl called inline is proof', () => {
    expect(idsOf('function f(p) { window.location.assign(toSafeAssetUrl(p)) }')).toEqual([])
  })

  test('an identifier const-initialised by toSafeAssetUrl is proof — follow-address.ts', () => {
    const source = [
      'function f(address) {',
      '  const safe = toSafeAssetUrl(address)',
      '  if (safe === undefined) return false',
      '  window.location.assign(safe)',
      '}',
    ].join('\n')
    expect(idsOf(source)).toEqual([])
  })

  test('the same proof holds at an href assignment', () => {
    const source = [
      'function f(address) {',
      '  const safe = toSafeAssetUrl(address)',
      '  if (safe !== undefined) { window.location.href = safe }',
      '}',
    ].join('\n')
    expect(idsOf(source)).toEqual([])
  })

  test('a bare parameter beside the asset check is still reported', () => {
    const source = [
      'function f(address) {',
      '  const safe = toSafeAssetUrl(address)',
      '  if (safe !== undefined) { window.location.assign(address) }',
      '}',
    ].join('\n')
    expect(idsOf(source)).toEqual(['unguardedNavigation'])
  })

  test('no predicate form exists for the asset check, so none is trusted', () => {
    const source = [
      'function f(address) {',
      '  if (isSafeAssetUrl(address)) { window.location.assign(address) }',
      '}',
    ].join('\n')
    expect(idsOf(source)).toEqual(['unguardedNavigation'])
  })
})

describe('the canonical contact check — a mail or phone address', () => {
  test('toSafeContactAddress called inline is proof', () => {
    expect(idsOf('function f(p) { window.location.assign(toSafeContactAddress(p)) }')).toEqual([])
  })

  test('an identifier const-initialised by toSafeContactAddress is proof — follow-contact.ts', () => {
    const source = [
      'function f(address) {',
      '  const contact = toSafeContactAddress(address)',
      '  if (contact === undefined || typeof window === "undefined") return false',
      '  window.location.assign(contact)',
      '  return true',
      '}',
    ].join('\n')
    expect(idsOf(source)).toEqual([])
  })

  test('a bare parameter beside the contact check is still reported', () => {
    const source = [
      'function f(address) {',
      '  const contact = toSafeContactAddress(address)',
      '  if (contact !== undefined) { window.location.assign(address) }',
      '}',
    ].join('\n')
    expect(idsOf(source)).toEqual(['unguardedNavigation'])
  })

  test('a fallthrough to the raw value is reported', () => {
    expect(idsOf('function f(x) { window.location.assign(toSafeContactAddress(x) ?? x) }')).toEqual(
      ['unguardedNavigation']
    )
  })

  test('no predicate form exists for the contact check, so none is trusted', () => {
    const source = [
      'function f(address) {',
      '  if (isSafeContactAddress(address)) { window.location.assign(address) }',
      '}',
    ].join('\n')
    expect(idsOf(source)).toEqual(['unguardedNavigation'])
  })

  test('a look-alike name is not the check', () => {
    expect(idsOf('function f(p) { window.location.assign(toContactAddress(p)) }')).toEqual([
      'unguardedNavigation',
    ])
  })
})

describe('laundering shapes the proof must NOT accept', () => {
  test('a fallthrough to the raw value is reported — toSafeAssetUrl(x) ?? x', () => {
    expect(idsOf('function f(x) { window.location.assign(toSafeAssetUrl(x) ?? x) }')).toEqual([
      'unguardedNavigation',
    ])
  })

  test('a let initialised by the check is reported — it can be rebound', () => {
    const source = 'function f(x) { let t = toSafeAssetUrl(x); t = x; window.location.assign(t) }'
    expect(idsOf(source)).toEqual(['unguardedNavigation'])
  })

  test('a destructured binding is reported — it holds PART of the checked string', () => {
    const source = 'function f(x) { const [t] = toSafeAssetUrl(x); window.location.assign(t) }'
    expect(idsOf(source)).toEqual(['unguardedNavigation'])
  })

  test('the checked value passed through another function is reported', () => {
    const source =
      'function f(x) { const t = toSafeAssetUrl(x); window.location.assign(decorate(t)) }'
    expect(idsOf(source)).toEqual(['unguardedNavigation'])
  })

  test('a const bound to a member call of the same name is reported', () => {
    const source = 'function f(x) { const t = urls.toSafeAssetUrl(x); window.location.assign(t) }'
    expect(idsOf(source)).toEqual(['unguardedNavigation'])
  })
})

describe('window.open — a new tab is a navigation sink too', () => {
  test('flags window.open on a raw value', () => {
    expect(idsOf('function f(x) { window.open(x, "_blank", "noopener,noreferrer") }')).toEqual([
      'unguardedNavigation',
    ])
  })

  test('accepts window.open on a checked value — follow-address.ts', () => {
    const source = [
      'function f(address) {',
      '  const safe = toSafeAssetUrl(address)',
      '  if (safe === undefined) return false',
      '  window.open(safe, "_blank", "noopener,noreferrer")',
      '}',
    ].join('\n')
    expect(idsOf(source)).toEqual([])
  })

  test('document.open() writes a document and is not a navigation sink', () => {
    expect(idsOf('function f() { document.open() }')).toEqual([])
  })
})

describe('hasSameOriginPrefix — the template-prefix proof', () => {
  test('an absolute path pins the origin whatever follows', () => {
    expect(hasSameOriginPrefix('/api/tables/')).toBe(true)
    expect(hasSameOriginPrefix('/a')).toBe(true)
  })

  test('an empty prefix proves nothing', () => {
    expect(hasSameOriginPrefix('')).toBe(false)
  })

  test('a lone slash proves nothing — the next character comes from a variable', () => {
    // `/` + `${x}` is `//evil.com` when x is `/evil.com`.
    expect(hasSameOriginPrefix('/')).toBe(false)
  })

  test('protocol-relative and backslash forms are rejected', () => {
    expect(hasSameOriginPrefix('//evil.com')).toBe(false)
    expect(hasSameOriginPrefix('/\\evil.com')).toBe(false)
  })

  test('a relative or absolute URL is not an absolute path', () => {
    expect(hasSameOriginPrefix('https://evil.com/')).toBe(false)
    expect(hasSameOriginPrefix('api/tables/')).toBe(false)
  })
})
