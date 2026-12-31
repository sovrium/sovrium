/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the prelude resolver shared by Sandbox Globals Drift and
 * CodeContext Mirror Parity. Each branch is asserted on a constructed input,
 * the failing ones above all: a resolver that quietly fell through to the
 * wrong source would make both checks compare text the boot gate never reads.
 */

import { describe, expect, test } from 'bun:test'
import {
  extractPreludeBinding,
  importsPreludeAsset,
  PRELUDE_ASSET,
  resolvePrelude,
  VALIDATOR_SOURCE,
} from './code-context-prelude'

const WIRED = `import CODE_CONTEXT_PRELUDE from './code-context-prelude.d.ts.txt' with { type: 'text' }\n`
const INLINE = 'const CODE_CONTEXT_PRELUDE = `export {};\ninterface CodeContext {}\n`\n'

describe('importsPreludeAsset', () => {
  test('accepts the default import of the asset with a text attribute', () => {
    expect(importsPreludeAsset(WIRED)).toBe(true)
  })

  test('rejects the import without `type: text` (Bun would load it as a module)', () => {
    expect(
      importsPreludeAsset(`import CODE_CONTEXT_PRELUDE from './code-context-prelude.d.ts.txt'\n`)
    ).toBe(false)
  })

  test('rejects the asset bound under another name', () => {
    expect(importsPreludeAsset(WIRED.replace('CODE_CONTEXT_PRELUDE', 'PRELUDE'))).toBe(false)
  })

  test('rejects another specifier', () => {
    expect(importsPreludeAsset(WIRED.replace('code-context-prelude', 'other'))).toBe(false)
  })
})

describe('extractPreludeBinding', () => {
  test('reads the cooked text of the inline literal', () => {
    expect(extractPreludeBinding(INLINE)).toBe('export {};\ninterface CodeContext {}\n')
  })

  test('returns undefined when the layer only imports the asset', () => {
    expect(extractPreludeBinding(WIRED)).toBeUndefined()
  })
})

describe('resolvePrelude', () => {
  test('prefers a wired asset', () => {
    const reading = resolvePrelude(WIRED, 'ASSET TEXT')
    expect(reading).toEqual({ ok: true, text: 'ASSET TEXT', origin: PRELUDE_ASSET })
  })

  test('prefers the asset even while an inline binding remains', () => {
    const reading = resolvePrelude(WIRED + INLINE, 'ASSET TEXT')
    expect(reading.ok && reading.text).toBe('ASSET TEXT')
  })

  test('FAILS on an asset layer.ts does not import, never falling back to the binding', () => {
    const reading = resolvePrelude(INLINE, 'ASSET TEXT')
    expect(reading.ok).toBe(false)
    expect(!reading.ok && reading.reason).toContain('does not import it')
  })

  test('falls back to the inline binding while the asset is absent', () => {
    const reading = resolvePrelude(INLINE, undefined)
    expect(reading).toEqual({
      ok: true,
      text: 'export {};\ninterface CodeContext {}\n',
      origin: VALIDATOR_SOURCE,
    })
  })

  test('FAILS when neither home holds the prelude', () => {
    const reading = resolvePrelude(WIRED, undefined)
    expect(reading.ok).toBe(false)
    expect(!reading.ok && reading.reason).toContain('neither')
  })
})
