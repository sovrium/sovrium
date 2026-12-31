/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Linter } from 'eslint'
import rule from './no-unguarded-url-attribute'

/**
 * Behavioural contract for `sovrium/no-unguarded-url-attribute`.
 *
 * The positive fixtures are a URL-valued attribute fed from
 * `getAttribute('data-…')`. The negative controls are `runtime/save-blob.ts` (a
 * `URL.createObjectURL` value) and `runtime/session-resolver.ts` (checked at
 * the caller, written in a builder) — so the rule cannot punish the canonical
 * form.
 *
 * The config carries an explicit `files` glob because flat config matches only
 * JavaScript extensions by default; without it a `.ts` filename lints NOTHING
 * and every assertion of silence passes vacuously.
 */
const linter = new Linter({ configType: 'flat' })

const config = [
  {
    files: ['**/*.{js,ts,tsx}'],
    languageOptions: { sourceType: 'module' },
    plugins: { sovrium: { rules: { 'no-unguarded-url-attribute': rule } } },
    rules: { 'sovrium/no-unguarded-url-attribute': 'error' },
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

const FLAGGED = ['unguardedUrlAttribute']

describe('unguarded URL-valued attributes', () => {
  test('flags setAttribute("src") fed from a data-* attribute — the reported shape', () => {
    expect(
      idsOf('function f(el, img) { img.setAttribute("src", el.getAttribute("data-avatar")) }')
    ).toEqual(FLAGGED)
  })

  test('flags every URL-valued attribute name, case-insensitively', () => {
    for (const name of ['href', 'action', 'formaction', 'srcdoc', 'xlink:href', 'data', 'SRC']) {
      expect(idsOf(`function f(el, v) { el.setAttribute("${name}", v) }`)).toEqual(FLAGGED)
    }
  })

  test('flags src / href / action property assignment', () => {
    expect(idsOf('function f(img, v) { img.src = v }')).toEqual(FLAGGED)
    expect(idsOf('function f(a, v) { a.href = v }')).toEqual(FLAGGED)
    expect(idsOf('function f(form, v) { form.action = v }')).toEqual(FLAGGED)
  })

  test('flags a template whose origin is decided by a variable', () => {
    expect(idsOf('function f(a, host) { a.href = `' + '${host}' + '/x` }')).toEqual(FLAGGED)
  })

  test('flags a home-made check — only the two canonical names are trusted', () => {
    const source = [
      'function f(el, img) {',
      '  const src = sanitizeUrl(el.getAttribute("data-avatar"))',
      '  img.setAttribute("src", src)',
      '}',
    ].join('\n')
    expect(idsOf(source)).toEqual(FLAGGED)
  })

  test('flags a string rewrite of DOM text — drawer-island.tsx:126', () => {
    const source = [
      'function f(form, id) {',
      '  const current = form.getAttribute("action")',
      '  const patched = current.replace("/records//update", `/records/' + '${id}' + '/update`)',
      '  form.setAttribute("action", patched)',
      '}',
    ].join('\n')
    expect(idsOf(source)).toEqual(FLAGGED)
  })

  test('a `let` rebound after the check is NOT trusted', () => {
    const source = [
      'function f(a, b, img) {',
      '  let src = toSafeAssetUrl(a)',
      '  src = b',
      '  img.setAttribute("src", src)',
      '}',
    ].join('\n')
    expect(idsOf(source)).toEqual(FLAGGED)
  })

  test('a builder parameter is NOT proven when one caller passes raw text', () => {
    const source = [
      'function build(src) { const img = document.createElement("img"); img.setAttribute("src", src); return img }',
      'function ok(v) { const src = toSafeAssetUrl(v); if (src !== undefined) build(src) }',
      'function bad(el) { build(el.getAttribute("data-src")) }',
    ].join('\n')
    expect(idsOf(source)).toEqual(FLAGGED)
  })

  test('a parameter of an EXPORTED builder is never proven — its callers are elsewhere', () => {
    const source = [
      'export function build(src) { const img = document.createElement("img"); img.setAttribute("src", src); return img }',
      'function ok(v) { const src = toSafeAssetUrl(v); if (src !== undefined) build(src) }',
    ].join('\n')
    expect(idsOf(source)).toEqual(FLAGGED)
  })

  test('a parameter of a builder exported by specifier is never proven', () => {
    const source = [
      'function build(src) { const img = document.createElement("img"); img.setAttribute("src", src); return img }',
      'function ok(v) { const src = toSafeAssetUrl(v); if (src !== undefined) build(src) }',
      'export { build }',
    ].join('\n')
    expect(idsOf(source)).toEqual(FLAGGED)
  })

  test('a builder nobody calls proves nothing', () => {
    expect(idsOf('function build(img, src) { img.setAttribute("src", src) }')).toEqual(FLAGGED)
  })

  test('mutual recursion terminates and proves nothing', () => {
    const source = [
      'function a(img, s) { img.setAttribute("src", s); b(img, s) }',
      'function b(img, s) { a(img, s) }',
    ].join('\n')
    expect(idsOf(source)).toEqual(FLAGGED)
  })
})

describe('negative controls', () => {
  test('the canonical check as a const initializer', () => {
    const source = [
      'function f(el, img) {',
      '  const src = toSafeAssetUrl(el.getAttribute("data-avatar"))',
      '  if (src !== undefined) img.setAttribute("src", src)',
      '}',
    ].join('\n')
    expect(idsOf(source)).toEqual([])
  })

  test('the canonical checks inline', () => {
    expect(idsOf('function f(img, v) { img.src = toSafeAssetUrl(v) }')).toEqual([])
    expect(idsOf('function f(a, v) { a.setAttribute("href", toSafeRedirectPath(v)) }')).toEqual([])
  })

  test('checked at the caller, written in a builder — session-resolver.ts', () => {
    const source = [
      'function avatarImage(binding, src, alt) {',
      '  const image = document.createElement("img")',
      '  image.setAttribute("src", src)',
      '  return image',
      '}',
      'function fill(element, binding) {',
      '  const src = toSafeAssetUrl(binding.src)',
      '  if (src !== undefined) element.replaceChildren(avatarImage(binding, src, ""))',
      '}',
    ].join('\n')
    expect(idsOf(source)).toEqual([])
  })

  test('a blob URL the page minted itself — save-blob.ts', () => {
    const source = [
      'function saveBlob(blob) {',
      '  const objectUrl = URL.createObjectURL(blob)',
      '  const anchor = document.createElement("a")',
      '  anchor.setAttribute("href", objectUrl)',
      '}',
    ].join('\n')
    expect(idsOf(source)).toEqual([])
  })

  test('literals and origin-pinning templates', () => {
    expect(idsOf('function f(a) { a.setAttribute("href", "/login") }')).toEqual([])
    expect(idsOf('function f(a) { a.href = `/login` }')).toEqual([])
    expect(idsOf('function f(a, id) { a.href = `/api/tables/' + '${id}' + '` }')).toEqual([])
  })

  test('non-URL attributes and compound assignment are out of scope', () => {
    expect(
      idsOf('function f(el, v) { el.setAttribute("alt", v); el.setAttribute("class", v) }')
    ).toEqual([])
    expect(idsOf('function f(el, v) { el.setAttribute(v, v) }')).toEqual([])
  })

  test('location.href is left to no-unguarded-navigation', () => {
    expect(idsOf('function f(v) { window.location.href = v }')).toEqual([])
    expect(idsOf('function f(v) { location.href = v }')).toEqual([])
  })

  test('JSX attributes are not sinks', () => {
    const tsx = [
      {
        files: ['**/*.jsx'],
        languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
        plugins: { sovrium: { rules: { 'no-unguarded-url-attribute': rule } } },
        rules: { 'sovrium/no-unguarded-url-attribute': 'error' },
      },
    ] as unknown as Linter.Config[]
    const messages = linter.verify('const x = (v) => <a href={v}>x</a>', tsx, 't.jsx')
    expect(messages.filter((m) => m.fatal)).toEqual([])
    expect(messages).toEqual([])
  })
})
