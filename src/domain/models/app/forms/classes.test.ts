/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { FORM_PARTS, FormClassesSchema, validateFormClassList } from './classes'

describe('FormClassesSchema and validateFormClassList', () => {
  const decodeClasses = Schema.decodeUnknownExit(FormClassesSchema)

  test('names every part of a hosted form, with per-state classes', () => {
    const result = decodeClasses({
      parts: { root: 'max-w-xl', submit: 'rounded-full px-6', option: 'p-2' },
      states: { invalid: { input: 'bg-destructive/5' }, hover: { submit: 'bg-primary/90' } },
    })
    expect(result._tag).toBe('Success')
    expect(FORM_PARTS).toContain('ending')
    expect(FORM_PARTS).toContain('navigation')
  })

  test('takes an arbitrary value loading an image from a path on this site', () => {
    expect(validateFormClassList("bg-[url('/brand/paper.avif')] bg-cover")).toBe(true)
    expect(validateFormClassList('bg-[url(/brand/paper.avif)]')).toBe(true)
  })

  test('refuses url() naming another host, a protocol-relative address, data: or a relative path', () => {
    for (const token of [
      'bg-[url(https://cdn.example.com/paper.png)]',
      "bg-[url('//cdn.example.com/paper.png')]",
      'bg-[url(data:image/png,AAAA)]',
      'bg-[url(paper.png)]',
    ]) {
      expect(validateFormClassList(`p-4 ${token}`)).toBe(
        `A class on a form may use url() only with a path on this site, starting with a single /; got ${JSON.stringify(token)}`
      )
    }
  })

  test('accepts an image of this site and refuses the other image functions with the general sentence', () => {
    expect(validateFormClassList("bg-[url('/brand/paper.avif')]")).toBe(true)
    expect(validateFormClassList('bg-[image(/brand/paper.avif)]')).toBe(
      '`className` may not carry `image(` inside an arbitrary value (found in `bg-[image(/brand/paper.avif)]`). Reference an asset through `design.imagery` or a `design.*` token and use the generated utility instead.'
    )
    expect(validateFormClassList('bg-[image-set(url(/a.avif)_1x)]')).toBe(
      '`className` may not carry `image-set(` inside an arbitrary value (found in `bg-[image-set(url(/a.avif)_1x)]`). Reference an asset through `design.imagery` or a `design.*` token and use the generated utility instead.'
    )
  })

  test('reports a backslash as a backslash, before the url() widening is read', () => {
    expect(validateFormClassList('bg-[u\\72l(//x.example/a.png)]')).toBe(
      '`className` may not carry a backslash, a semicolon, a brace or a control character (found a backslash at character 6 of `bg-[u\\72l(//x.example/a.png)]`). No class name holds one: write the class without it instead.'
    )
  })

  test('refuses a double-quoted image of this site, its single-quoted twin accepted', () => {
    expect(validateFormClassList('bg-[url("/brand/paper.avif")]')).toBe(
      '`className` may hold a double quote only around an attribute selector\'s value, as in `[data-state="open"]`, holding letters, digits, `-`, `_`, `.`, `:` or `/`, in a class without a single quote (found a double quote at character 9 of `bg-[url("/brand/paper.avif")]`). Write the value in single quotes instead.'
    )
    expect(validateFormClassList("bg-[url('/brand/paper.avif')]")).toBe(true)
  })

  test('keeps refusing the other constructs a class list may not carry', () => {
    expect(validateFormClassList('content-[attr(data-x)]')).not.toBe(true)
    expect(validateFormClassList('bg-[image-set(/a.avif_1x)]')).not.toBe(true)
  })

  test('refuses a state class written with its own prefix', () => {
    expect(decodeClasses({ states: { hover: { submit: 'hover:bg-primary' } } })._tag).toBe(
      'Failure'
    )
  })
})
