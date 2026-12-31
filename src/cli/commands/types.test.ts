/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'bun:test'
import {
  CONFIG_TSCONFIG,
  CONFIG_TYPES_DECLARATION,
} from '@/infrastructure/assets/embedded-config-types.generated'
import { tsconfigReport, writeConfigTypesFiles } from './types'

/**
 * Unit tests for the file-writing half of `sovrium types`.
 *
 * The end-to-end contract (a generated workspace type-checks, rejects a typo,
 * and validates with no `node_modules`) is pinned against the COMPILED BINARY
 * by `specs/infrastructure/binary-packaging-tier/typescript-config-authoring.spec.ts`
 * — that tier is the only one that can catch a source/binary divergence. What
 * is checked here is the clobber policy, which is a decision rather than a
 * packaging property and deserves a fast, direct probe: the declaration is
 * regenerated every run, and a user-authored tsconfig is never touched.
 */

/**
 * Run `body` against a fresh temp directory, removing it afterwards.
 *
 * A per-test scope rather than a shared `afterEach` ledger: Bun runs these
 * concurrently within the file, and a module-level array of paths is exactly
 * the shared mutable state that makes one test's cleanup delete another's
 * workspace.
 */
const withTempDir = async (body: (dir: string) => Promise<void>): Promise<void> => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-types-unit-'))
  try {
    await body(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

describe('writeConfigTypesFiles', () => {
  it('writes both the declaration and a tsconfig into an empty directory', async () =>
    withTempDir(async (dir) => {
      const result = await writeConfigTypesFiles(dir)

      expect(result.tsconfigWritten).toBe(true)
      expect(await readFile(join(dir, 'sovrium.d.ts'), 'utf8')).toBe(CONFIG_TYPES_DECLARATION)
      expect(await readFile(join(dir, 'tsconfig.json'), 'utf8')).toBe(CONFIG_TSCONFIG)
    }))

  it('regenerates a stale declaration — it is generated and must track the binary', async () =>
    withTempDir(async (dir) => {
      await writeFile(join(dir, 'sovrium.d.ts'), '// stale declaration from an older binary\n')

      await writeConfigTypesFiles(dir)

      expect(await readFile(join(dir, 'sovrium.d.ts'), 'utf8')).toBe(CONFIG_TYPES_DECLARATION)
    }))

  it('never clobbers a user-authored tsconfig.json', async () =>
    withTempDir(async (dir) => {
      const authored = '{ "compilerOptions": { "jsx": "react-jsx" } }\n'
      await writeFile(join(dir, 'tsconfig.json'), authored)

      const result = await writeConfigTypesFiles(dir)

      // Preserved byte-for-byte: overwriting someone's compiler configuration
      // is not an acceptable side effect of asking for types.
      expect(await readFile(join(dir, 'tsconfig.json'), 'utf8')).toBe(authored)
      expect(result.tsconfigWritten).toBe(false)
      // The declaration still lands — the two files are independent.
      expect(await readFile(join(dir, 'sovrium.d.ts'), 'utf8')).toBe(CONFIG_TYPES_DECLARATION)
    }))

  it('creates the target directory when it does not exist yet (--output <dir>)', async () =>
    withTempDir(async (parent) => {
      const nested = join(parent, 'config', 'types')

      const result = await writeConfigTypesFiles(nested)

      expect(result.declarationPath).toBe(join(nested, 'sovrium.d.ts'))
      expect(await readFile(join(nested, 'sovrium.d.ts'), 'utf8')).toBe(CONFIG_TYPES_DECLARATION)
    }))
})

describe('tsconfigReport', () => {
  it('reports just the path when the tsconfig was written', () => {
    expect(tsconfigReport('/tmp/app/tsconfig.json', true)).toEqual(['/tmp/app/tsconfig.json'])
  })

  it('says what the author must check when an existing tsconfig was preserved', () => {
    const rows = tsconfigReport('/tmp/app/tsconfig.json', false).join('\n')

    // Silence would be the harmful answer: an author whose `include` excludes
    // the declaration gets TS2307 on every config and no hint as to why.
    expect(rows).toContain('already exists')
    expect(rows).toContain('sovrium.d.ts')
  })
})
