/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { serializeJsonForScript } from './json-script-serialization'

describe('serializeJsonForScript', () => {
  test('emits ordinary JSON unchanged when no angle bracket is present', () => {
    expect(serializeJsonForScript({ '@type': 'Organization', name: 'Acme' })).toBe(
      '{"@type":"Organization","name":"Acme"}'
    )
  })

  test('escapes every `<` so a `</script>` inside a value cannot close the tag', () => {
    const output = serializeJsonForScript({ name: 'Acme</script><img src=x onerror="alert(1)">' })
    // The literal sequence the HTML tokenizer scans for must not survive.
    expect(output).not.toContain('</script')
    expect(output).not.toContain('<')
    expect(output).toContain('\\u003c/script')
  })

  test('round-trips the value EXACTLY — nothing is stripped or truncated', () => {
    // The guard against a "fix" that sanitises the content instead of escaping
    // the delimiter: consumers must still read what the author wrote.
    const hostile = 'Acme</script><img src=x onerror="alert(1)">'
    const parsed = JSON.parse(serializeJsonForScript({ name: hostile })) as { name: string }
    expect(parsed.name).toBe(hostile)
  })

  test('escapes `<` in keys as well as values', () => {
    const output = serializeJsonForScript({ '</script>': 'x' })
    expect(output).not.toContain('<')
    expect(JSON.parse(output)).toEqual({ '</script>': 'x' })
  })

  test('honours the indent argument', () => {
    expect(serializeJsonForScript({ a: 1 }, 2)).toBe('{\n  "a": 1\n}')
  })

  test('escapes inside a nested structure, not just the top level', () => {
    const output = serializeJsonForScript({ items: [{ headline: 'a</script>b' }] })
    expect(output).not.toContain('<')
    expect(JSON.parse(output)).toEqual({ items: [{ headline: 'a</script>b' }] })
  })

  test('answers an empty body rather than the string "undefined"', () => {
    expect(serializeJsonForScript(undefined)).toBe('')
  })

  test('answers an empty body for a function, which `JSON.stringify` also drops', () => {
    // The second input for which `JSON.stringify` returns `undefined` rather
    // than a string. Emitting the literal text `undefined` into a script body
    // is a syntax error for every consumer, so both must collapse to ''.
    expect(serializeJsonForScript(() => 'x')).toBe('')
  })

  // ==========================================================================
  // One test per escaped character. Each asserts BOTH halves of the contract:
  // the raw character does not survive into the script body, AND the value
  // still round-trips through `JSON.parse` byte for byte. An escape that only
  // satisfied the first half would be a sanitiser, not a serializer.
  // ==========================================================================

  test('escapes `>` and round-trips it', () => {
    const output = serializeJsonForScript({ note: 'Q4 > Q3' })
    expect(output).not.toContain('>')
    expect(output).toContain('\\u003e')
    expect(JSON.parse(output)).toEqual({ note: 'Q4 > Q3' })
  })

  test('escapes `&` and round-trips it', () => {
    const output = serializeJsonForScript({ name: 'Smith & Sons' })
    expect(output).not.toContain('&')
    expect(output).toContain('\\u0026')
    expect(JSON.parse(output)).toEqual({ name: 'Smith & Sons' })
  })

  test('escapes U+2028 LINE SEPARATOR, which `JSON.stringify` emits raw', () => {
    // Legal inside a JSON string, but illegal inside a pre-ES2019 JavaScript
    // string literal — so an unescaped one turns the payload into a
    // `SyntaxError` for anything that evaluates the block as JS.
    const lineSeparator = String.fromCharCode(0x20_28)
    const raw = JSON.stringify({ bio: `a${lineSeparator}b` })
    expect(raw).toContain(lineSeparator) // the hazard is real: stringify leaves it

    const output = serializeJsonForScript({ bio: `a${lineSeparator}b` })
    expect(output).not.toContain(lineSeparator)
    expect(output).toContain('\\u2028')
    expect(JSON.parse(output)).toEqual({ bio: `a${lineSeparator}b` })
  })

  test('escapes U+2029 PARAGRAPH SEPARATOR, which `JSON.stringify` emits raw', () => {
    const paragraphSeparator = String.fromCharCode(0x20_29)
    const raw = JSON.stringify({ bio: `a${paragraphSeparator}b` })
    expect(raw).toContain(paragraphSeparator)

    const output = serializeJsonForScript({ bio: `a${paragraphSeparator}b` })
    expect(output).not.toContain(paragraphSeparator)
    expect(output).toContain('\\u2029')
    expect(JSON.parse(output)).toEqual({ bio: `a${paragraphSeparator}b` })
  })

  test('leaves `/` alone so URLs are not rewritten', () => {
    // Escaping `<` already makes `</script>` unrepresentable. Escaping `/` as
    // well would turn every `https://schema.org` in every JSON-LD document
    // into `https:\/\/schema.org` for no security gain.
    const output = serializeJsonForScript({ '@context': 'https://schema.org' })
    expect(output).toContain('https://schema.org')
  })

  test('escapes every hazard at once without corrupting the document shape', () => {
    const lineSeparator = String.fromCharCode(0x20_28)
    const hostile = `</script><img src=x onerror="a&b">${lineSeparator}tail`
    const output = serializeJsonForScript({ headline: hostile })

    expect(output).not.toContain('<')
    expect(output).not.toContain('>')
    expect(output).not.toContain('&')
    expect(output).not.toContain(lineSeparator)
    // The structural braces and quotes are untouched — only string CONTENT was
    // rewritten, which is what makes the output still parse.
    expect(JSON.parse(output)).toEqual({ headline: hostile })
  })
})
