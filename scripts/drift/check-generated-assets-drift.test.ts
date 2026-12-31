/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the generated-assets drift REGISTRY.
 *
 * The registry tests do not run a generator. They pin the `ALWAYS_ON_ASSETS` rows, because a
 * deleted row is the one failure this check cannot report on itself: it keeps
 * running, keeps printing a tidy list of ✓ lines, and keeps exiting 0 — it just
 * stops covering the asset. Silence reads identically to success.
 *
 * That is also why the admin preset has no sha256 drift check of its own: a
 * second check hashing the same bytes would restate a weaker assertion. What
 * needs a guard is the row, and it is guarded here.
 *
 * Every path asserted below must also EXIST on disk; a row pointing at a
 * renamed file would otherwise pass this test and fail the real check with a
 * confusing "committed generated file not found".
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import { templateSlugs } from '../build/generate-template-design-records'
import { nonCanonicalNodeModulesRefusal } from '../lib/runtime-assets'
import { THROWAWAY_RUNTIME_MANIFEST_ENV } from '../lib/throwaway-runtime-manifest'
import {
  ALWAYS_ON_ASSETS,
  checkAssets,
  gateChildEnv,
  generatorBudget,
  groupByGenerator,
  runGenerator,
  type GeneratedAsset,
} from './check-generated-assets-drift'

const ROOT = resolve(import.meta.dir, '..', '..')

const rowFor = (file: string): GeneratedAsset | undefined =>
  ALWAYS_ON_ASSETS.find((asset) => asset.file === file)

const indexOf = (file: string): number => ALWAYS_ON_ASSETS.findIndex((a) => a.file === file)

const ADMIN_PRESET = 'src/infrastructure/assets/embedded-admin-preset.generated.ts'
const CONFIG_TYPES = 'src/infrastructure/assets/embedded-config-types.generated.ts'
const CSS_ASSETS = 'src/infrastructure/css/generated-css-assets.generated.ts'

// =============================================================================
// Registry integrity
// =============================================================================

describe('ALWAYS_ON_ASSETS integrity', () => {
  test('every row names a file that exists', () => {
    for (const asset of ALWAYS_ON_ASSETS) {
      expect({ file: asset.file, exists: existsSync(resolve(ROOT, asset.file)) }).toEqual({
        file: asset.file,
        exists: true,
      })
    }
  })

  test('every row names a generator that exists', () => {
    for (const asset of ALWAYS_ON_ASSETS) {
      expect({ gen: asset.generator, exists: existsSync(resolve(ROOT, asset.generator)) }).toEqual({
        gen: asset.generator,
        exists: true,
      })
    }
  })

  test('every prerequisite names a script that exists', () => {
    for (const asset of ALWAYS_ON_ASSETS) {
      for (const prerequisite of asset.prerequisites ?? []) {
        expect({ pre: prerequisite, exists: existsSync(resolve(ROOT, prerequisite)) }).toEqual({
          pre: prerequisite,
          exists: true,
        })
      }
    }
  })

  test('no file is registered twice', () => {
    const files = ALWAYS_ON_ASSETS.map((a) => a.file)
    expect(new Set(files).size).toBe(files.length)
  })

  test('every row carries a non-empty fix command', () => {
    for (const asset of ALWAYS_ON_ASSETS) {
      expect(asset.fixCommand.length).toBeGreaterThan(10)
    }
  })
})

// =============================================================================
// The admin console preset — coverage pinned, not duplicated
// =============================================================================

describe('admin preset coverage', () => {
  test('the preset is covered by a row', () => {
    expect(rowFor(ADMIN_PRESET)).toBeDefined()
  })

  test('its fix command is the one a human can actually run', () => {
    expect(rowFor(ADMIN_PRESET)?.fixCommand).toBe('bun run build:admin-preset')
  })

  /**
   * Ordering is load-bearing, not cosmetic. The preset is a `src/` file, and
   * `src/` is what the Tailwind candidate scanner walks, so the CSS corpus must be built from the SETTLED
   * preset bytes. Reversed, the binary ships a console whose own chrome classes
   * were never compiled — an unstyled `/_admin`, with no error anywhere.
   */
  test('the preset is regenerated BEFORE the CSS corpus', () => {
    expect(indexOf(ADMIN_PRESET)).toBeGreaterThanOrEqual(0)
    expect(indexOf(ADMIN_PRESET)).toBeLessThan(indexOf(CSS_ASSETS))
  })

  test('the design-system derivations precede the preset', () => {
    const design = ALWAYS_ON_ASSETS.filter((a) =>
      a.generator.endsWith('generate-default-design.ts')
    )
    // Six since the desktop shell's `theme.generated.css` joined its
    // `tokens.generated.css`. The count is asserted rather than left open
    // because a derivation silently dropping off this list is the failure this
    // whole file exists to catch.
    expect(design.length).toBe(6)
    for (const asset of design) {
      expect(indexOf(asset.file)).toBeLessThan(indexOf(ADMIN_PRESET))
    }
  })

  test("the desktop shell's tokens and theme map are covered, and only those live outside src/", () => {
    // The shell compiles the engine's recipes but not its stylesheet, so its
    // tokens and its theme map are generated files in a foreign tree. That makes
    // them the only rows here whose path leaves `src/`, and saying so keeps a
    // future reader from "fixing" the path back.
    const design = ALWAYS_ON_ASSETS.filter((a) =>
      a.generator.endsWith('generate-default-design.ts')
    )
    const outside = design.filter((a) => !a.file.startsWith('src/'))
    expect(outside.map((a) => a.file)).toEqual([
      'desktop/src/tokens.generated.css',
      'desktop/src/theme.generated.css',
    ])
  })
})

// =============================================================================
// Each template's design records — one row per file, one generator
// =============================================================================

describe('template design records coverage', () => {
  const TEMPLATE_GENERATOR = 'scripts/build/generate-template-design-records.ts'
  const templateRows = () => ALWAYS_ON_ASSETS.filter((a) => a.generator === TEMPLATE_GENERATOR)

  test('the rows cover every template directory that has a manifest', () => {
    // An independent walk: the generator's own listing must not be the only
    // witness that every template is held.
    const manifests = [...new Bun.Glob('*/template.yaml').scanSync(join(ROOT, 'src/templates'))]
    expect(manifests.length).toBeGreaterThan(0)
    expect(templateSlugs().length).toBe(manifests.length)
  })

  test('every template contributes its DESIGN.md, sidecar and PRODUCT.md, after the root records', () => {
    for (const slug of templateSlugs()) {
      for (const name of ['DESIGN.md', '.impeccable/design.json', 'PRODUCT.md']) {
        const file = `src/templates/${slug}/${name}`
        expect({ file, after: indexOf(file) > indexOf('.impeccable/design.json') }).toEqual({
          file,
          after: true,
        })
      }
    }
  })

  test('they share one generator, so it runs once for all of them', () => {
    const groups = groupByGenerator(templateRows())
    expect(groups.length).toBe(1)
    expect(
      templateRows().every((a) => a.fixCommand === 'bun run build:template-design-records')
    ).toBe(true)
  })
})

// =============================================================================
// The `sovrium types` payload — freshness, which the shape check cannot give
// =============================================================================

describe('embedded config types coverage', () => {
  test('the payload is covered by a row', () => {
    expect(rowFor(CONFIG_TYPES)).toBeDefined()
  })

  /**
   * Its generator inlines `tmp/config-types.d.ts`, which is gitignored. Without
   * the prerequisite the row reports a generator-error on any clean checkout —
   * i.e. it would be a check that never actually checks.
   */
  test('it declares the build-types prerequisite', () => {
    expect(rowFor(CONFIG_TYPES)?.prerequisites).toEqual(['scripts/build/build-types.ts'])
  })

  test('its fix command runs both halves, in order', () => {
    const fix = rowFor(CONFIG_TYPES)?.fixCommand ?? ''
    expect(fix).toContain('scripts/build/build-types.ts')
    expect(fix).toContain('scripts/build/generate-embedded-config-types.ts')
    expect(fix.indexOf('build-types.ts')).toBeLessThan(
      fix.indexOf('generate-embedded-config-types')
    )
  })

  /**
   * Every other prerequisite is the template generator; a third kind deserves a
   * reread.
   */
  test('it is the only row with a prerequisite other than the template generator', () => {
    const withPrereqs = ALWAYS_ON_ASSETS.filter((a) =>
      (a.prerequisites ?? []).some((p) => p !== 'scripts/build/generate-templates.ts')
    )
    expect(withPrereqs.map((a) => a.file)).toEqual([CONFIG_TYPES])
  })
})

// =============================================================================
// The generated templates — composed from scripts/build/template-sources/
// =============================================================================

describe('generated templates coverage', () => {
  const GENERATOR = 'scripts/build/generate-templates.ts'
  const CATALOG = 'src/templates/catalog.json'
  const STATIC_ASSETS = 'src/infrastructure/assets/embedded-static-assets.generated.ts'

  test('the catalogue is a row of the template generator, with its fix command', () => {
    expect(rowFor(CATALOG)).toEqual({
      file: CATALOG,
      generator: GENERATOR,
      fixCommand: 'bun run build:templates',
    })
  })

  test('its rows come before every design record, which read the trees it writes', () => {
    const lastGenerated = Math.max(
      ...ALWAYS_ON_ASSETS.filter((a) => a.generator === GENERATOR).map((a) => indexOf(a.file))
    )
    const firstRecord = ALWAYS_ON_ASSETS.findIndex(
      (a) => a.generator === 'scripts/build/generate-template-design-records.ts'
    )
    expect(lastGenerated).toBeLessThan(firstRecord)
  })

  test('the design records and the static-asset manifest run it first', () => {
    const consumers = ALWAYS_ON_ASSETS.filter(
      (a) =>
        a.generator === 'scripts/build/generate-template-design-records.ts' ||
        a.file === STATIC_ASSETS
    )
    expect(consumers.length).toBeGreaterThan(1)
    expect(consumers.every((a) => (a.prerequisites ?? []).includes(GENERATOR))).toBe(true)
  })

  test('its rows share one group, so it runs once for all of them', () => {
    const groups = groupByGenerator(ALWAYS_ON_ASSETS.filter((a) => a.generator === GENERATOR))
    expect(groups.length).toBe(1)
  })
})

// Helpers for the cycle tests below, at module scope.

const withTree = async (
  files: Readonly<Record<string, string>>,
  body: (root: string) => Promise<void>
): Promise<void> => {
  const root = mkdtempSync(join(tmpdir(), 'sovrium-generated-assets-drift-'))
  try {
    for (const [file, text] of Object.entries(files)) writeFileSync(join(root, file), text)
    await body(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/** A fake generator writing every file it owns, the way the real ones do. */
const writerFor =
  (root: string, writes: Readonly<Record<string, Readonly<Record<string, string>>>>) =>
  (script: string) =>
    Effect.sync(() => {
      for (const [file, text] of Object.entries(writes[script] ?? {})) {
        writeFileSync(join(root, file), text)
      }
      return { ok: script in writes, output: '' }
    })

const row = (file: string, generator: string): GeneratedAsset => ({
  file,
  generator,
  fixCommand: `bun run ${generator}`,
})

// =============================================================================
// The cycle itself — a stale sibling of a shared generator must FAIL
// =============================================================================

describe('checkAssets hermeticity (canary)', () => {
  /**
   * The blind spot this pins, measured on the in-binary manual's pair: the docs
   * generator writes the manifest AND the behaviour payload. Checked one row at
   * a time, the manifest row regenerated both and restored only the manifest;
   * the behaviour row then compared a freshly regenerated file against itself
   * and reported `current` — while leaving it rewritten in the tree.
   */
  test('a stale file written by a generator shared with an EARLIER row fails', async () => {
    await withTree({ 'manifest.ts': 'fresh-manifest', 'behaviour.ts': 'STALE' }, async (root) => {
      const run = writerFor(root, {
        'gen-docs': { 'manifest.ts': 'fresh-manifest', 'behaviour.ts': 'fresh-behaviour' },
      })
      const outcomes = await Effect.runPromise(
        checkAssets([row('manifest.ts', 'gen-docs'), row('behaviour.ts', 'gen-docs')], root, run)
      )
      expect(outcomes.map((o) => [o.file, o.kind])).toEqual([
        ['manifest.ts', 'clean'],
        ['behaviour.ts', 'drift'],
      ])
      // And the committed bytes are back: a check run never dirties the tree.
      expect(readFileSync(join(root, 'behaviour.ts'), 'utf8')).toBe('STALE')
    })
  })

  test('a generator writing ANOTHER group’s file cannot launder it', async () => {
    await withTree({ 'a.ts': 'fresh-a', 'b.ts': 'STALE' }, async (root) => {
      const run = writerFor(root, {
        'gen-a': { 'a.ts': 'fresh-a', 'b.ts': 'fresh-b' },
        'gen-b': { 'b.ts': 'fresh-b' },
      })
      const outcomes = await Effect.runPromise(
        checkAssets([row('a.ts', 'gen-a'), row('b.ts', 'gen-b')], root, run)
      )
      expect(outcomes.map((o) => [o.file, o.kind])).toEqual([
        ['a.ts', 'clean'],
        ['b.ts', 'drift'],
      ])
      expect(readFileSync(join(root, 'b.ts'), 'utf8')).toBe('STALE')
    })
  })

  test('a fully current tree reads clean and runs each generator once', async () => {
    await withTree({ 'x.ts': 'X', 'y.ts': 'Y' }, async (root) => {
      const calls: string[] = []
      const inner = writerFor(root, { gen: { 'x.ts': 'X', 'y.ts': 'Y' } })
      const run = (script: string) =>
        Effect.suspend(() => {
          calls.push(script)
          return inner(script)
        })
      const outcomes = await Effect.runPromise(
        checkAssets([row('x.ts', 'gen'), row('y.ts', 'gen')], root, run)
      )
      expect(outcomes.every((o) => o.kind === 'clean')).toBe(true)
      expect(calls).toEqual(['gen'])
    })
  })

  test('a failing generator leaves every row of its group unverified, never clean', async () => {
    await withTree({ 'x.ts': 'X', 'y.ts': 'Y' }, async (root) => {
      const outcomes = await Effect.runPromise(
        checkAssets([row('x.ts', 'broken'), row('y.ts', 'broken')], root, writerFor(root, {}))
      )
      expect(outcomes.map((o) => o.kind)).toEqual(['generator-error', 'generator-error'])
    })
  })
})

describe('root design records coverage', () => {
  /**
   * The root DESIGN.md and its sidecar are one generator's two outputs. Both
   * rows, in this order (the generator writes DESIGN.md first, so the sidecar
   * is never older than the file it extends), with the fix command a human
   * types.
   */
  test('DESIGN.md and its sidecar are covered by one generator, DESIGN.md first', () => {
    const rows = ALWAYS_ON_ASSETS.filter(
      (a) => a.generator === 'scripts/build/generate-design-md.ts'
    )
    expect(rows).toEqual([
      {
        file: 'DESIGN.md',
        generator: 'scripts/build/generate-design-md.ts',
        fixCommand: 'bun run build:design-md',
      },
      {
        file: '.impeccable/design.json',
        generator: 'scripts/build/generate-design-md.ts',
        fixCommand: 'bun run build:design-md',
      },
    ])
  })

  test('they are regenerated after the design derivations they read', () => {
    const lastDesign = Math.max(
      ...ALWAYS_ON_ASSETS.filter((a) => a.generator.endsWith('generate-default-design.ts')).map(
        (a) => indexOf(a.file)
      )
    )
    expect(indexOf('DESIGN.md')).toBeGreaterThan(lastDesign)
  })
})

describe('groupByGenerator', () => {
  test('the docs pair shares one group, so one generation feeds both comparisons', () => {
    const groups = groupByGenerator(ALWAYS_ON_ASSETS)
    const docs = groups.find((g) => g.generator === 'scripts/build/generate-embedded-docs.ts')
    expect(docs?.assets.map((a) => a.file)).toEqual([
      'src/infrastructure/assets/embedded-docs.generated.ts',
      'src/infrastructure/assets/embedded-docs-behaviour.generated.ts',
    ])
  })

  /**
   * The runtime row is the one row with arguments: `--dist-dir <scratch>`, the
   * build the gate made from source. If the arguments were dropped on the way to
   * the runner, the generator would read the checkout's own `dist/` again, the
   * stale-`dist/` blind spot this replaced, and nothing else would notice.
   */
  test('generator arguments reach the runner and keep their own group', async () => {
    await withTree({ 'x.ts': 'X', 'y.ts': 'Y' }, async (root) => {
      const calls: (readonly string[])[] = []
      const inner = writerFor(root, { gen: { 'x.ts': 'X', 'y.ts': 'Y' } })
      const run = (script: string, args: readonly string[] = []) =>
        Effect.suspend(() => {
          calls.push([script, ...args])
          return inner(script)
        })
      const rows = [
        row('x.ts', 'gen'),
        { ...row('y.ts', 'gen'), generatorArgs: ['--dist-dir', '/s'] },
      ]
      expect(groupByGenerator(rows)).toHaveLength(2)
      const outcomes = await Effect.runPromise(checkAssets(rows, root, run))
      expect(outcomes.every((o) => o.kind === 'clean')).toBe(true)
      expect(calls).toEqual([['gen'], ['gen', '--dist-dir', '/s']])
    })
  })
})

// =============================================================================
// The embedded release notes — coverage pinned
// =============================================================================

describe('embedded changelog coverage', () => {
  const CHANGELOG_PAYLOAD = 'src/infrastructure/assets/embedded-changelog.generated.json'

  /**
   * The binary prints this payload as its own release notes. Without a row, a
   * hand edit of `CHANGELOG.md` (or a release path that skipped the
   * regeneration) would leave the committed payload stale.
   */
  test('the payload is covered by a row with its runnable fix command', () => {
    expect(rowFor(CHANGELOG_PAYLOAD)).toEqual({
      file: CHANGELOG_PAYLOAD,
      generator: 'scripts/build/generate-embedded-changelog.ts',
      fixCommand: 'bun run build:changelog',
    })
  })
})

// =============================================================================
// The throwaway opt-out never reaches this gate's children
// =============================================================================

describe('throwaway opt-out is scrubbed from the gate', () => {
  const dirs: string[] = []
  const exportedBefore = process.env[THROWAWAY_RUNTIME_MANIFEST_ENV]
  afterEach(() => {
    if (exportedBefore === undefined) delete process.env[THROWAWAY_RUNTIME_MANIFEST_ENV]
    else process.env[THROWAWAY_RUNTIME_MANIFEST_ENV] = exportedBefore
  })
  afterAll(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })))

  /** A checkout whose node_modules is a symlink: the shape the guard exists to refuse. */
  const symlinkedCheckout = (): string => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-gate-optout-'))
    dirs.push(root)
    mkdirSync(join(root, 'elsewhere'))
    symlinkSync(join(root, 'elsewhere'), join(root, 'node_modules'))
    return root
  }

  /**
   * A stand-in generator that decides exactly as the real one does
   * (`nonCanonicalNodeModulesRefusal(root, process.env)`), for `root`, and
   * prints the verdict plus what it saw of the opt-out.
   */
  const probeGenerator = (root: string): string => {
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-gate-probe-'))
    dirs.push(dir)
    const file = join(dir, 'probe.ts')
    writeFileSync(
      file,
      [
        `import { nonCanonicalNodeModulesRefusal } from ${JSON.stringify(join(ROOT, 'scripts/lib/runtime-assets'))}`,
        `const verdict = nonCanonicalNodeModulesRefusal(${JSON.stringify(root)}, process.env) === null ? 'BYPASSED' : 'REFUSED'`,
        `console.log(verdict + ' ' + (process.env.${THROWAWAY_RUNTIME_MANIFEST_ENV} ?? '<unset>'))`,
      ].join('\n')
    )
    return file
  }

  /**
   * The case to catch: a shell exported the opt-out naming the checkout the
   * gate judges. The realpath binding cannot catch this (the path IS the root
   * being built), so without the scrub the generator stands down. Run through
   * the gate's real `runGenerator` spawn.
   */
  test('an exported opt-out naming the judged checkout does not bypass the guard in the gate', async () => {
    const checkout = symlinkedCheckout()
    process.env[THROWAWAY_RUNTIME_MANIFEST_ENV] = checkout
    // Precondition: outside the gate, the exported variable DOES bypass.
    expect(nonCanonicalNodeModulesRefusal(checkout, process.env)).toBeNull()

    const result = await Effect.runPromise(runGenerator(probeGenerator(checkout)))
    expect(result).toEqual({ ok: true, output: 'REFUSED <unset>' })
  }, 30_000)

  test('an exported opt-out naming the primary checkout never reaches a gate child', async () => {
    process.env[THROWAWAY_RUNTIME_MANIFEST_ENV] = ROOT
    const result = await Effect.runPromise(runGenerator(probeGenerator(symlinkedCheckout())))
    expect(result.output).toBe('REFUSED <unset>')
  }, 30_000)

  test('gateChildEnv drops only the opt-out', () => {
    expect(
      gateChildEnv({ PATH: '/usr/bin', HOME: '/h', [THROWAWAY_RUNTIME_MANIFEST_ENV]: ROOT })
    ).toEqual({ PATH: '/usr/bin', HOME: '/h' })
  })
})

describe('generatorBudget', () => {
  test('keeps three minutes on an idle machine and stretches under load, capped at 3x', () => {
    expect(generatorBudget({ load1: 2, cores: 14 }).ms).toBe(180_000)
    expect(generatorBudget({ load1: 28, cores: 14 }).ms).toBe(360_000)
    const capped = generatorBudget({ load1: 140, cores: 14 })
    expect(capped.ms).toBe(540_000)
    expect(capped.capped).toBe(true)
  })
})
