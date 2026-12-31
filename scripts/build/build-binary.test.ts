/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import * as Effect from 'effect/Effect'
import { LAYER_CHILDREN } from '../../eslint/layout'
import { REPO_ROOT } from '../lib/drift/walk'
import { REAL_TREE_TEST_TIMEOUT_MS } from '../lib/real-tree-test-budget'
import { runtimeFlags } from './binary-runtime-flags'
import {
  BINARY_ENTRY_POINTS,
  DOCS_BEHAVIOUR_MIN_BYTES,
  DOCS_MANIFEST_MIN_BYTES,
  SKILLS_MANIFEST_MIN_BYTES,
  SKILLS_MIN_COUNT,
  planDocsPayload,
  verifyChangelogPayload,
  verifyCommittedDocsPayload,
  verifyEmbeddedSkillsPayload,
  compileEntryRoot,
  windowsResourceFlags,
} from './build-binary'
import { STORY_ROOTS, docsPayloadPaths } from './generate-embedded-docs'

const windows = {
  name: 'windows-x64',
  bunTarget: 'bun-windows-x64',
  outfile: 'sovrium-windows-x64.exe',
}
const darwin = {
  name: 'darwin-arm64',
  bunTarget: 'bun-darwin-arm64',
  outfile: 'sovrium-darwin-arm64',
}

describe('runtimeFlags', () => {
  test('names the files loaded at start, trimmed or not', () => {
    const files = ['--no-compile-autoload-bunfig', '--compile-autoload-dotenv']
    expect(runtimeFlags({})).toEqual(['--trim', ...files])
    expect(runtimeFlags({ SOVRIUM_BUILD_NO_TRIM: '1' })).toEqual(files)
  })
})

describe('windowsResourceFlags', () => {
  test('sets the PE version resources when building Windows ON Windows', () => {
    const flags = windowsResourceFlags(windows, '1.2.3', 'win32')
    expect(flags).toContain('--windows-title=Sovrium')
    expect(flags).toContain('--windows-version=1.2.3')
    expect(flags).toContain('--windows-publisher=ESSENTIAL SERVICES')
  })

  test('describes the product with its current one-liner, not a retired line', () => {
    // PRODUCT.md § Positioning: the one-liner is "One config, any app."; public
    // copy does not say "configuration-as-code interpreter".
    const description = windowsResourceFlags(windows, '1.2.3', 'win32').find((flag) =>
      flag.startsWith('--windows-description=')
    )
    expect(description).toContain('One config, any app.')
    expect(description).not.toContain('configuration-as-code')
  })

  test('emits nothing when cross-compiling Windows from a non-Windows host', () => {
    // Bun: "Except for `hideConsole`, you do not have access to these flags when
    // cross-compiling because they depend on Windows APIs." Passing them anyway
    // does not warn — it produces an .exe with Bun's own file properties.
    expect(windowsResourceFlags(windows, '1.2.3', 'linux')).toEqual([])
    expect(windowsResourceFlags(windows, '1.2.3', 'darwin')).toEqual([])
  })

  test('emits nothing for a non-Windows target, even on a Windows host', () => {
    expect(windowsResourceFlags(darwin, '1.2.3', 'win32')).toEqual([])
  })

  test('carries no icon flag', () => {
    // The only .ico in the tree belongs to the desktop shell, and the engine
    // reaching into `desktop/` for an asset would couple two trees ADR-036
    // deliberately keeps apart.
    expect(windowsResourceFlags(windows, '1.2.3', 'win32').join(' ')).not.toContain(
      '--windows-icon'
    )
  })
})

describe('compile entry points', () => {
  test('the CLI is the first entry point and the code-step worker is embedded beside it', () => {
    expect(BINARY_ENTRY_POINTS[0]).toBe('src/cli/index.ts')
    expect(BINARY_ENTRY_POINTS).toContain(
      'src/application/use-cases/automations/action-handlers/code-step-worker.ts'
    )
    expect(BINARY_ENTRY_POINTS).toContain(
      'src/infrastructure/database/drizzle/sqlite-reader-worker.ts'
    )
  })

  test('every entry point sits under src/, so Bun embeds them relative to src/', () => {
    // The worker is spawned inside the binary as
    // `<root>/application/use-cases/automations/action-handlers/code-step-worker.ts`.
    // An entry point outside src/ would move the embed root to the repository
    // root and every worker to `<root>/src/application/...`.
    expect(compileEntryRoot(BINARY_ENTRY_POINTS)).toBe('src')
  })

  test('compileEntryRoot is the deepest shared directory', () => {
    expect(compileEntryRoot(['src/cli/index.ts', 'src/cli/runtime/w.ts'])).toBe('src/cli')
    expect(compileEntryRoot(['src/cli/index.ts', 'scripts/w.ts'])).toBe('')
    expect(compileEntryRoot(['src/a/b/x.ts', 'src/a/c/y.ts'])).toBe('src/a')
    expect(compileEntryRoot(['src/ab/x.ts', 'src/a/y.ts'])).toBe('src')
  })
})

// ---------------------------------------------------------------------------
// The manual payload branch
// ---------------------------------------------------------------------------

const scratch = mkdtempSync(join(tmpdir(), 'sovrium-binary-docs-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/** A synthetic root, so both branches are testable without the real tree. */
const makeRoot = (name: string): string => {
  const root = join(scratch, name)
  mkdirSync(root, { recursive: true })
  return root
}

const withStoryRoots = (root: string, roots: readonly string[]): string => {
  for (const storyRoot of roots) mkdirSync(join(root, storyRoot), { recursive: true })
  return root
}

/**
 * The real committed payload, copied into a synthetic root, with every fragment
 * it names materialized as an empty file.
 *
 * The fragments have to exist because the verification checks that they do —
 * copying the payload alone would produce a root that is ONLY ever a failure
 * case, and a test that cannot express the passing shape cannot express a
 * departure from it either.
 */
const withCommittedPayload = (root: string): string => {
  const real = docsPayloadPaths(REPO_ROOT)
  const target = docsPayloadPaths(root)
  mkdirSync(join(target.manifest, '..'), { recursive: true })
  cpSync(real.manifest, target.manifest)
  cpSync(real.behaviour, target.behaviour)

  for (const match of readFileSync(target.manifest, 'utf8').matchAll(
    /^import _d\d+ from '\.\.\/\.\.\/\.\.\/(.+?)' with \{ type: 'file' \}$/gm
  )) {
    const fragment = join(root, match[1] as string)
    mkdirSync(join(fragment, '..'), { recursive: true })
    writeFileSync(fragment, '')
  }
  return root
}

const runPlan = (root: string) => Effect.runSync(Effect.result(planDocsPayload(root)))
const runVerify = (root: string) =>
  Effect.runPromise(Effect.result(verifyCommittedDocsPayload(root)))

describe('planDocsPayload', () => {
  test('regenerates when the whole user-story corpus is present', () => {
    const result = runPlan(withStoryRoots(makeRoot('full'), STORY_ROOTS))
    expect(result._tag).toBe('Success')
    expect(result._tag === 'Success' && result.success._tag).toBe('Regenerate')
  })

  test('the real checkout regenerates — a full tree never takes the committed payload', () => {
    // The guard on the guard: if this ever flipped, every
    // build would stop failing closed on an edited acceptance criterion.
    const result = runPlan(REPO_ROOT)
    expect(result._tag === 'Success' && result.success._tag).toBe('Regenerate')
  })

  test('uses the committed payload when no story root exists, and says why', () => {
    const result = runPlan(makeRoot('no-docs'))
    expect(result._tag).toBe('Success')
    if (result._tag !== 'Success' || result.success._tag !== 'UseCommitted') {
      throw new Error('expected UseCommitted')
    }
    expect(result.success.reason).toContain('without its docs')
    expect(result.success.reason).toContain(STORY_ROOTS[0] as string)
  })

  test('fails on a PARTIAL corpus rather than picking either branch', () => {
    // Neither of the two trees. Regenerating would ship a manual short
    // by whole personas; using the committed payload would hide a broken tree.
    const result = runPlan(withStoryRoots(makeRoot('partial'), [STORY_ROOTS[0] as string]))
    expect(result._tag).toBe('Failure')
    expect(result._tag === 'Failure' && result.failure.message).toContain('Partial')
  })
})

describe('verifyCommittedDocsPayload', () => {
  test(
    'accepts the real committed payload and counts it',
    async () => {
      const result = await runVerify(withCommittedPayload(makeRoot('committed')))
      expect(result._tag).toBe('Success')
      if (result._tag !== 'Success') throw new Error('expected Success')
      // Floors, not exact counts: the payload grows with the manual.
      expect(result.success.fragments).toBeGreaterThan(100)
      expect(result.success.articles).toBeGreaterThan(50)
    },
    REAL_TREE_TEST_TIMEOUT_MS
  )

  test('refuses a missing payload', async () => {
    const result = await runVerify(makeRoot('absent'))
    expect(result._tag).toBe('Failure')
    expect(result._tag === 'Failure' && result.failure.message).toContain('missing')
  })

  test('refuses a payload that parses but describes nothing', async () => {
    // What a generator that collected nothing writes. It is valid TypeScript,
    // it imports cleanly, and the binary built from it renders an empty manual.
    const root = makeRoot('stub')
    const paths = docsPayloadPaths(root)
    mkdirSync(join(paths.manifest, '..'), { recursive: true })
    writeFileSync(paths.manifest, 'export const EMBEDDED_DOCS = {}\n')
    writeFileSync(paths.behaviour, 'export const EMBEDDED_DOCS_BEHAVIOUR = {}\n')
    const result = await runVerify(root)
    expect(result._tag).toBe('Failure')
    expect(result._tag === 'Failure' && result.failure.message).toContain('too small')
  })

  test('refuses a manifest naming a fragment that is not on disk', async () => {
    // Unchecked, a missing fragment leaves the compile to report an unresolved import minutes later, never naming
    // the manual.
    const root = withCommittedPayload(makeRoot('stripped'))
    const paths = docsPayloadPaths(root)
    // Re-point one import at a file nothing created, keeping the file large.
    const text = readFileSync(paths.manifest, 'utf8').replace(
      /^import _d0 from '.+?' with \{ type: 'file' \}$/m,
      "import _d0 from '../../../src/docs/nowhere.md' with { type: 'file' }"
    )
    writeFileSync(paths.manifest, text)
    const result = await runVerify(root)
    expect(result._tag).toBe('Failure')
    expect(result._tag === 'Failure' && result.failure.message).toContain('not')
    expect(result._tag === 'Failure' && result.failure.message).toContain('nowhere.md')
  })

  test('the floors sit between an empty payload and the real one', () => {
    // A floor above the real payload fails every build; a floor below an empty
    // one catches nothing. Both ends are asserted so neither drifts silently.
    const real = docsPayloadPaths(REPO_ROOT)
    expect(DOCS_MANIFEST_MIN_BYTES).toBeGreaterThan(2000)
    expect(DOCS_BEHAVIOUR_MIN_BYTES).toBeGreaterThan(2000)
    expect(Bun.file(real.manifest).size).toBeGreaterThan(DOCS_MANIFEST_MIN_BYTES)
    expect(Bun.file(real.behaviour).size).toBeGreaterThan(DOCS_BEHAVIOUR_MIN_BYTES)
  })
})

describe('verifyEmbeddedSkillsPayload', () => {
  test('the skill-count floor sits at or under the declared skills', () => {
    // The build cannot read LAYER_CHILDREN (a build does not import the lint
    // configuration), so the floor is a constant held here instead.
    expect(SKILLS_MIN_COUNT).toBeGreaterThan(0)
    expect(SKILLS_MIN_COUNT).toBeLessThanOrEqual((LAYER_CHILDREN['skills'] ?? []).length)
  })

  test('passes on the committed payload, and the byte floor is well under it', async () => {
    const result = await Effect.runPromise(Effect.result(verifyEmbeddedSkillsPayload(REPO_ROOT)))
    expect(result._tag).toBe('Success')
    expect(
      Bun.file(join(REPO_ROOT, 'src/infrastructure/assets/embedded-skills.generated.ts')).size
    ).toBeGreaterThan(SKILLS_MANIFEST_MIN_BYTES)
  })

  test('refuses a stub payload', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-skills-stub-'))
    mkdirSync(join(root, 'src/infrastructure/assets'), { recursive: true })
    writeFileSync(
      join(root, 'src/infrastructure/assets/embedded-skills.generated.ts'),
      'export const EMBEDDED_SKILLS = {}\n'
    )
    const result = await Effect.runPromise(Effect.result(verifyEmbeddedSkillsPayload(root)))
    rmSync(root, { recursive: true, force: true })
    expect(result._tag).toBe('Failure')
  })
})

describe('verifyChangelogPayload', () => {
  const version = (
    JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as {
      readonly version: string
    }
  ).version

  test('passes on the committed payload for the version this checkout carries', async () => {
    const result = await Effect.runPromise(
      Effect.result(verifyChangelogPayload(REPO_ROOT, version))
    )
    expect(result._tag).toBe('Success')
  })

  test('refuses a version the payload has no entry for', async () => {
    const result = await Effect.runPromise(
      Effect.result(verifyChangelogPayload(REPO_ROOT, '999.0.0'))
    )
    expect(result._tag).toBe('Failure')
  })

  test('refuses a tree with no payload at all', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sovrium-changelog-stub-'))
    const result = await Effect.runPromise(Effect.result(verifyChangelogPayload(root, version)))
    rmSync(root, { recursive: true, force: true })
    expect(result._tag).toBe('Failure')
  })
})
