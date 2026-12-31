/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the Sandbox Globals Drift checker.
 *
 * The detector's whole value is that it FIRES, so most of these assert a
 * positive detection on a constructed-bad input rather than a clean pass on a
 * good one — a green run is otherwise ambiguous between "compliant" and "check
 * never fires".
 *
 * The extraction tests carry most of the weight: the probe itself is exercised
 * end-to-end by the live-tree test at the bottom, but the AST readers are what
 * decide WHAT gets probed, and a reader that silently returns `[]` would turn
 * the whole check into a no-op that reports success.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  PRELUDE_ASSET,
  PRELUDE_ASSET_SPECIFIER,
  VALIDATOR_SOURCE,
} from '../lib/drift/code-context-prelude'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import {
  extractHintGlobals,
  extractPreludeAmbientValues,
  extractPreludeSource,
  extractSandboxGlobals,
  firstSentence,
  probeSandboxGlobals,
  runSandboxGlobalsDrift,
} from './check-sandbox-globals-drift'

describe('extractSandboxGlobals', () => {
  test('reads the shorthand keys of the vm.createContext allowlist', () => {
    const source = `
      const compileExecuteFn = (source: string) => {
        return (context) => {
          const sandbox: Record<string, unknown> = {
            console,
            JSON,
            Buffer,
            setTimeout,
            context,
          }
          return vm.createContext(sandbox)
        }
      }
    `
    expect(extractSandboxGlobals(source)).toEqual(['console', 'JSON', 'Buffer', 'setTimeout'])
  })

  test('excludes `context` — it is the execute() parameter, not an ambient global', () => {
    const source = `const sandbox: Record<string, unknown> = { console, context }`
    expect(extractSandboxGlobals(source)).toEqual(['console'])
  })

  test('counts a `name: expr` shim as a granted global — the key is what user code reaches', () => {
    // The worker grants `console` as `console: consoleShim()`: still bound
    // under the name `console` inside the vm context, so it must still be
    // probed, bound and listed in the hint.
    const source = `const sandbox: Record<string, unknown> = { console: consoleShim(), JSON, 'Intl': Intl }`
    expect(extractSandboxGlobals(source)).toEqual(['console', 'JSON', 'Intl'])
  })

  test('ignores computed keys and spreads — they name nothing statically', () => {
    const source = `const sandbox: Record<string, unknown> = { JSON, [key]: value, ...extra }`
    expect(extractSandboxGlobals(source)).toEqual(['JSON'])
  })

  test('returns empty when the binding is renamed (fail-loud signal)', () => {
    const source = `const globals: Record<string, unknown> = { console, JSON }`
    expect(extractSandboxGlobals(source)).toEqual([])
  })

  test('returns empty when the binding is not an object literal (fail-loud signal)', () => {
    const source = `const sandbox = buildSandbox(context)`
    expect(extractSandboxGlobals(source)).toEqual([])
  })
})

describe('extractPreludeSource', () => {
  test('reads a no-substitution template literal', () => {
    const source = 'const CODE_CONTEXT_PRELUDE = `export {};\ndeclare const Buffer: B;\n`'
    expect(extractPreludeSource(source)).toBe('export {};\ndeclare const Buffer: B;\n')
  })

  test('reads a template WITH substitutions, joining the static spans', () => {
    // Guards against a future interpolation silently reading as "prelude not
    // found", which would fail the check for the wrong reason.
    const source = 'const CODE_CONTEXT_PRELUDE = `head ${x} tail`'
    expect(extractPreludeSource(source)).toBe('head  tail')
  })

  test('returns undefined when the binding is renamed (fail-loud signal)', () => {
    const source = 'const PRELUDE = `export {};`'
    expect(extractPreludeSource(source)).toBeUndefined()
  })
})

describe('extractPreludeAmbientValues', () => {
  test('collects declare const / function / class', () => {
    const prelude = `export {};
declare const Buffer: BufferConstructor;
declare function fetch(url: string): Promise<unknown>;
declare class Blob {}
`
    expect(extractPreludeAmbientValues(prelude)).toEqual(['Buffer', 'fetch', 'Blob'])
  })

  test('excludes interface and type — they create no runtime binding', () => {
    // This exclusion is load-bearing: the real prelude declares `interface
    // Buffer` and `type BufferEncoding` alongside `declare const Buffer`.
    // Counting the type-only ones would demand runtime bindings for names that
    // never needed one.
    const prelude = `export {};
interface Buffer extends Uint8Array {}
type BufferEncoding = 'utf8' | 'hex';
interface CodeContext { readonly env: Record<string, string>; }
declare const Buffer: BufferConstructor;
`
    expect(extractPreludeAmbientValues(prelude)).toEqual(['Buffer'])
  })

  test('ignores a non-ambient const (the prelude never emits one, but be exact)', () => {
    const prelude = `export {};\nconst notAmbient = 1;\n`
    expect(extractPreludeAmbientValues(prelude)).toEqual([])
  })
})

describe('extractHintGlobals', () => {
  test('reads the string-literal array', () => {
    const source = `const SANDBOX_GLOBAL_NAMES: ReadonlyArray<string> = ['console', 'Buffer']`
    expect(extractHintGlobals(source)).toEqual(['console', 'Buffer'])
  })

  test('unwraps an `as const` assertion', () => {
    const source = `const SANDBOX_GLOBAL_NAMES = ['console', 'Buffer'] as const`
    expect(extractHintGlobals(source)).toEqual(['console', 'Buffer'])
  })

  test('returns undefined when the binding is absent (fail-loud signal)', () => {
    expect(extractHintGlobals(`const OTHER = ['console']`)).toBeUndefined()
  })
})

describe('firstSentence', () => {
  test('keeps only the leading sentence of a validator diagnostic', () => {
    expect(firstSentence("Cannot find name 'x'. Code actions run in a sandbox that …")).toBe(
      "Cannot find name 'x'."
    )
  })

  test('passes a single-sentence message through unchanged', () => {
    expect(firstSentence("Cannot find name 'x'.")).toBe("Cannot find name 'x'.")
  })
})

describe('probeSandboxGlobals', () => {
  test('reports NOTHING for globals the startup validator can resolve', async () => {
    expect(await probeSandboxGlobals(['console', 'JSON', 'Buffer', 'Map'])).toEqual([])
  }, 30_000)

  test('enumerates EVERY unresolvable global, not just the first', async () => {
    // `validateAll` short-circuits on the first failure, so a single-pass
    // implementation would report one name and hide the rest — the developer
    // would fix one, re-run, and discover the next. This is the assertion
    // that keeps the iterative re-probe honest.
    const failures = await probeSandboxGlobals([
      'console',
      '__sovriumMissingA',
      'Buffer',
      '__sovriumMissingB',
    ])
    expect(failures.map((f) => f.global).sort()).toEqual(['__sovriumMissingA', '__sovriumMissingB'])
    for (const failure of failures) {
      expect(failure.message).toContain('Cannot find name')
    }
  }, 60_000)
})

describe('runSandboxGlobalsDrift (live tree)', () => {
  test(
    'the committed sandbox allowlist and validator prelude are in sync',
    async () => {
      const outcome = await runSandboxGlobalsDrift()
      // Print the report on failure so the unit-test output is as actionable as
      // the standalone CLI's.
      expect(outcome.ok ? '' : outcome.report).toBe('')
      expect(outcome.report).toContain('resolve in the startup validator')
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test('fails loud when the runtime allowlist cannot be parsed', async () => {
    // Pointed at a tree with no `src/` at all: an unreadable source of truth
    // must be an error, never "zero globals to guard, all clean".
    await expect(runSandboxGlobalsDrift('/nonexistent-sovrium-root')).rejects.toThrow()
  }, 30_000)
})

const RUNTIME_PATH = 'src/application/use-cases/automations/action-handlers/code-step-worker.ts'

describe('runSandboxGlobalsDrift — the prelude asset', () => {
  test('an asset layer.ts does not import fails LOUD before any probe runs', async () => {
    const repoRoot = join(import.meta.dir, '..', '..')
    const root = mkdtempSync(join(tmpdir(), 'sovrium-sandbox-globals-'))
    try {
      for (const path of [RUNTIME_PATH, VALIDATOR_SOURCE]) {
        mkdirSync(dirname(join(root, path)), { recursive: true })
        writeFileSync(join(root, path), readFileSync(join(repoRoot, path), 'utf8'))
      }
      // The real layer.ts imports the asset, so unwire it here: the probe is an
      // asset on disk that the layer does NOT read.
      const layer = readFileSync(join(root, VALIDATOR_SOURCE), 'utf8')
      const unwired = layer
        .split('\n')
        .filter((line) => !line.includes(PRELUDE_ASSET_SPECIFIER))
        .join('\n')
      expect(unwired).not.toBe(layer)
      writeFileSync(join(root, VALIDATOR_SOURCE), unwired)
      writeFileSync(join(root, PRELUDE_ASSET), 'export {};\n')
      const outcome = await runSandboxGlobalsDrift(root)
      expect(outcome.ok).toBe(false)
      expect(outcome.report).toContain('does not import it')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
