/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { omitUndefinedKeys } from '@/domain/kernel/config-parsing/undefined-keys'
import { CodeElementTypeLiteral, CodeFrameSchema, codeElementFields } from './code-element'

describe('CodeElementTypeLiteral', () => {
  const decode = Schema.decodeUnknownSync(CodeElementTypeLiteral)

  test('should accept "code"', () => {
    expect(decode('code')).toBe('code')
  })

  test('should reject other values', () => {
    expect(() => decode('pre')).toThrow()
  })
})

describe('CodeFrameSchema', () => {
  const decode = Schema.decodeUnknownSync(CodeFrameSchema)

  test('should accept the three frame kinds', () => {
    expect(decode('none')).toBe('none')
    expect(decode('file')).toBe('file')
    expect(decode('terminal')).toBe('terminal')
  })

  test('should reject frame kinds it does not draw', () => {
    expect(() => decode('shell')).toThrow()
    expect(() => decode('window')).toThrow()
    expect(() => decode('')).toThrow()
  })
})

describe('codeElementFields', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(codeElementFields))

  test('should expose every chrome field at the top level', () => {
    // Declared as siblings of `props`, not inside it: `props` is an open record
    // where any key validates, so a chrome option declared there would be inert
    // and a typo in it would never be reported.
    expect(codeElementFields.codeFrame).toBeDefined()
    expect(codeElementFields.filename).toBeDefined()
    expect(codeElementFields.terminalLabel).toBeDefined()
    expect(codeElementFields.copy).toBeDefined()
    expect(codeElementFields.copyLabel).toBeDefined()
    expect(codeElementFields.copiedLabel).toBeDefined()
    expect(codeElementFields.output).toBeDefined()
    expect(codeElementFields.lineNumbers).toBeDefined()
  })

  test('should accept lineNumbers as a top-level boolean, absent by default', () => {
    // Opt-in, unlike the `code-editor` control whose own `lineNumbers` defaults
    // to true. Defaulting this one on would put a gutter beside every code block
    // in every shipped app, so an omitted key must decode to `undefined` rather
    // than to `true` — that is the assertion protecting existing pages.
    expect(decode({ type: 'code', content: 'x' }).lineNumbers).toBeUndefined()
    expect(decode({ type: 'code', content: 'x', lineNumbers: true }).lineNumbers).toBe(true)
    expect(decode({ type: 'code', content: 'x', lineNumbers: false }).lineNumbers).toBe(false)
  })

  test('should reject a non-boolean lineNumbers rather than accept it silently', () => {
    // The whole point of keeping it off the open `props` bag: there, a wrong
    // type and a misspelled key would both validate.
    expect(() => decode({ type: 'code', content: 'x', lineNumbers: 'yes' })).toThrow()
  })

  test('should decode a file-framed snippet', () => {
    const decoded = decode({
      codeFrame: 'file',
      filename: 'hello-world.yaml',
      content: 'name: hello-world\n',
    })

    expect(decoded.codeFrame).toBe('file')
    expect(decoded.filename).toBe('hello-world.yaml')
  })

  test('should decode a terminal-framed command with its output', () => {
    const decoded = decode({
      codeFrame: 'terminal',
      terminalLabel: 'terminal',
      content: 'sovrium start hello-world.yaml',
      output: 'Sovrium listening on http://localhost:3000',
    })

    expect(decoded.codeFrame).toBe('terminal')
    expect(decoded.terminalLabel).toBe('terminal')
    expect(decoded.output).toBe('Sovrium listening on http://localhost:3000')
  })

  test('should default copy to true', () => {
    // A code block nobody can copy serves no reader, so the useful behaviour is
    // the DEFAULT rather than an opt-in.
    expect(decode({ content: 'bun install' }).copy).toBe(true)
  })

  test('should let copy be switched off explicitly', () => {
    expect(decode({ content: 'bun install', copy: false }).copy).toBe(false)
  })

  test('should accept custom copy button labels', () => {
    const decoded = decode({
      content: 'bun install',
      copyLabel: 'Copier',
      copiedLabel: 'Copie faite',
    })

    expect(decoded.copyLabel).toBe('Copier')
    expect(decoded.copiedLabel).toBe('Copie faite')
  })

  test('should leave the frame unset when nothing is configured', () => {
    // Precedence step 4: no codeFrame, no filename, no output ⇒ the renderer
    // resolves 'none'. The schema records absence; it does not pre-resolve.
    const decoded = decode({ content: 'const x = 42' })

    expect(decoded.codeFrame).toBeUndefined()
    expect(decoded.filename).toBeUndefined()
    expect(decoded.output).toBeUndefined()
  })

  test('should allow filename and output to carry an inferred frame', () => {
    // Precedence steps 2 and 3: `filename` alone implies 'file', `output` alone
    // implies 'terminal'. Both are valid WITHOUT an explicit codeFrame, so the
    // schema must not require the pair.
    expect(decode({ filename: 'app.ts', content: 'export default {}' }).filename).toBe('app.ts')
    expect(decode({ content: 'bun test', output: '12 pass' }).output).toBe('12 pass')
  })

  test('should allow an explicit codeFrame to override an inferable one', () => {
    // Precedence step 1: an explicit 'none' beats the `filename` that would
    // otherwise infer 'file' — the filename still labels the block for
    // assistive technology without drawing chrome.
    const decoded = decode({
      codeFrame: 'none',
      filename: 'app.ts',
      content: 'export default {}',
    })

    expect(decoded.codeFrame).toBe('none')
    expect(decoded.filename).toBe('app.ts')
  })

  test('should reject a non-string output', () => {
    expect(() => decode({ content: 'bun test', output: 12 })).toThrow()
  })

  test('should keep the pre-existing content and props fields', () => {
    // The chrome is additive: `content` and the open `props` passthrough that
    // carries `language`/`lineNumbers` must keep working unchanged.
    expect(codeElementFields.content).toBeDefined()
    expect(codeElementFields.props).toBeDefined()

    const decoded = decode({ props: { language: 'bash' }, content: 'bun install' })
    expect(decoded.content).toBe('bun install')
  })

  test('should leave every Code Block option unset when none is configured', () => {
    // Additive: a block that names none of these options decodes without them, so
    // the renderer's defaults (no wrap, line 1, nothing highlighted, default size
    // and variant) stay the renderer's.
    const decoded = decode({ content: 'bun install' })
    expect(decoded.wrap).toBeUndefined()
    expect(decoded.startLine).toBeUndefined()
    expect(decoded.highlightLines).toBeUndefined()
    expect(decoded.size).toBeUndefined()
    expect(decoded.variant).toBeUndefined()
  })

  test('should decode an excerpt quoted with its own line numbers', () => {
    const decoded = decode({
      content: 'const port = 3000\nserve({ port })\n',
      lineNumbers: true,
      startLine: 40,
      highlightLines: [41],
      wrap: true,
    })
    expect(decoded.startLine).toBe(40)
    expect(decoded.highlightLines).toEqual([41])
    expect(decoded.wrap).toBe(true)
  })

  test('should reject a startLine that is not a whole number of 1 or more', () => {
    // Line 0 and negative lines name nothing a reader can find in a file, and a
    // fractional line is a typo that would otherwise draw "40.5" in the gutter.
    expect(() => decode({ content: 'x', startLine: 0 })).toThrow()
    expect(() => decode({ content: 'x', startLine: -3 })).toThrow()
    expect(() => decode({ content: 'x', startLine: 40.5 })).toThrow()
    expect(() => decode({ content: 'x', startLine: '40' })).toThrow()
  })

  test('should reject highlightLines entries that are not line numbers', () => {
    expect(() => decode({ content: 'x', highlightLines: [0] })).toThrow()
    expect(() => decode({ content: 'x', highlightLines: [1.5] })).toThrow()
    expect(() => decode({ content: 'x', highlightLines: 3 })).toThrow()
  })

  test('should accept a highlightLines number past the last line', () => {
    // The snippet's length is content, which can come from a record or an
    // endpoint; the config cannot know it, so an out-of-range line highlights
    // nothing instead of failing validation.
    expect(decode({ content: 'one line', highlightLines: [12] }).highlightLines).toEqual([12])
  })

  test("should accept shadcn's two sizes and two variants, and nothing else", () => {
    expect(decode({ content: 'x', size: 'sm' }).size).toBe('sm')
    expect(decode({ content: 'x', size: 'default' }).size).toBe('default')
    expect(decode({ content: 'x', variant: 'destructive' }).variant).toBe('destructive')
    expect(decode({ content: 'x', variant: 'default' }).variant).toBe('default')
    expect(() => decode({ content: 'x', size: 'lg' })).toThrow()
    expect(() => decode({ content: 'x', variant: 'error' })).toThrow()
  })

  test('should reject a non-boolean wrap', () => {
    expect(() => decode({ content: 'x', wrap: 'yes' })).toThrow()
  })
})

// A key holding `undefined` in a TypeScript config means "not written", so it
// gets the default. The config pipeline removes such keys before decoding
// (`omitUndefinedKeys`, called by `decodeAppConfigObject`); the schema alone
// refuses a present `undefined`, under Effect 4.1 and 4.2 alike. The last case
// pins that, so a change of either half is seen here first.
describe('codeElementFields — the copy default', () => {
  const decode = Schema.decodeUnknownSync(Schema.Struct(codeElementFields))
  const base = { type: 'code', content: 'bun install' }

  test('an omitted copy decodes to true', () => {
    expect(decode(base).copy).toBe(true)
  })

  test('an explicit copy is kept', () => {
    expect(decode({ ...base, copy: false }).copy).toBe(false)
  })

  test('a copy set to undefined is read as omitted and decodes to true', () => {
    expect(decode(omitUndefinedKeys({ ...base, copy: undefined })).copy).toBe(true)
  })

  test('the bare schema refuses a present undefined, which the pipeline removes first', () => {
    expect(() => decode({ ...base, copy: undefined })).toThrow()
  })
})
