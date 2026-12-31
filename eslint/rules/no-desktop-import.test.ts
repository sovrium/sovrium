/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { ESLint, Linter } from 'eslint'
import ts from 'typescript'
import { parser } from 'typescript-eslint'
import rule, { DESKTOP_PACKAGE, PATH_ALIASES } from './no-desktop-import'

/**
 * Behavioural contract for `sovrium/no-desktop-import`.
 *
 * Explicit `files` glob + TypeScript parser, and a throw on parse errors: see
 * `no-vendor-import.test.ts` for why a silent fixture would otherwise pass
 * vacuously.
 */
const REPO_ROOT = join(import.meta.dir, '..', '..')
const IMPORTER = 'src/infrastructure/computer/probe.ts'

const linter = new Linter({ configType: 'flat', cwd: REPO_ROOT })

const config = [
  {
    files: ['**/*.{js,ts,tsx}'],
    plugins: { sovrium: { rules: { 'no-desktop-import': rule } } },
    rules: { 'sovrium/no-desktop-import': 'error' },
    languageOptions: { parser, ecmaVersion: 2022 as const, sourceType: 'module' as const },
  },
] as unknown as Linter.Config[]

const idsOf = (source: string, filename = join(REPO_ROOT, IMPORTER)): readonly string[] => {
  const messages = linter.verify(source, config, filename)
  const fatal = messages.filter((m) => m.fatal)
  if (fatal.length > 0) {
    throw new Error(`Fixture failed to parse: ${fatal.map((m) => m.message).join('; ')}`)
  }
  return messages.map((m) => m.messageId ?? '?')
}

describe('every way to import the shell', () => {
  test.each([
    ['a relative path', `import { tell } from '../../../desktop/src/tell'`],
    ['a type-only import', `import type { Tell } from '../../../desktop/src/tell'`],
    ['a side-effect import', `import '../../../desktop/src/main'`],
    ['a data file', `import x from '../../../desktop/package.json' with { type: 'json' }`],
    ['a re-export', `export { tell } from '../../../desktop/src/tell'`],
    ['an export-all', `export * from '../../../desktop/src/tell'`],
    ['a dynamic import', `const m = () => import('../../../desktop/src/tell')`],
    ['a template literal', 'const m = () => import(`../../../desktop/src/tell`)'],
    ['an import type', `type M = typeof import('../../../desktop/src/tell')`],
    ['a require', `const m = require('../../../desktop/src/tell')`],
    ['an import-equals', `import m = require('../../../desktop/src/tell')`],
    ['the folder itself', `import m from '../../../desktop'`],
    ['a climb out of the src alias', `import m from '@/../desktop/src/tell'`],
    ['a climb out of the specs alias', `import m from '@/specs/../desktop/src/tell'`],
    ['a detour', `import m from '../../../src/../desktop/src/tell'`],
    ['a root-relative path', `import m from 'desktop/src/tell'`],
    ['an absolute path', `import m from '${REPO_ROOT}/desktop/src/tell'`],
    ['the shell as a package', `import m from '${DESKTOP_PACKAGE}/src/tell'`],
  ])('flags %s', (_name, source) => {
    expect(idsOf(source)).toEqual(['desktopImport'])
  })

  test('resolves from the importing file, given as a repo-relative path too', () => {
    expect(idsOf(`import m from '../desktop/src/tell'`, 'src/index.ts')).toEqual(['desktopImport'])
  })

  test('names the specifier and the fix', () => {
    const [message] = linter.verify(`import '../../../desktop/src/main'`, config, IMPORTER)
    expect(message?.message).toContain('../../../desktop/src/main')
    expect(message?.message).toContain('vite-plugin-engine-source.ts')
  })
})

describe("the engine's own modules named after the desktop are not the shell", () => {
  test.each([
    `import { isDesktopEnv } from '@/domain/models/process-env/desktop'`,
    `import { x } from './desktop'`,
    `import { x } from './desktop/frames'`,
    `import { x } from '../desktop/frames'`,
    `import { x } from '../../desktop/frames'`,
    `import { x } from './computer-desktop-channel'`,
    `import { x } from '../../../desktop-tools/x'`,
    `import { x } from 'some-pkg/desktop/x'`,
    `import { x } from '${DESKTOP_PACKAGE}-theme'`,
    `import { startDesktop } from '@/specs/fixtures/desktop-shell'`,
    `const path = 'desktop/src-tauri/computer-channel-vectors.json'`,
    `const text = readFileSync('../../../desktop/src-tauri/computer-channel-vectors.json')`,
  ])('%s', (source) => {
    expect(idsOf(source)).toEqual([])
  })
})

describe('what the rule takes from other files', () => {
  test('its aliases are the ones tsconfig.json declares', () => {
    const { config: tsconfig } = ts.readConfigFile(join(REPO_ROOT, 'tsconfig.json'), (path) =>
      readFileSync(path, 'utf8')
    )
    const paths: Readonly<Record<string, readonly string[]>> = tsconfig.compilerOptions.paths
    const strip = (glob: string): string => glob.replace(/^\.\//, '').replace(/\*$/, '')
    // `sovrium` names one file, `src/index.ts`, so it is no way into a folder.
    const { sovrium, ...folders } = paths
    expect(sovrium).toEqual(['./src/index.ts'])
    expect(
      Object.entries(folders).flatMap(([key, targets]) =>
        targets.map((t) => [strip(key), strip(t)])
      )
    ).toEqual(expect.arrayContaining(PATH_ALIASES.map((row) => [...row])))
    expect(Object.keys(folders)).toHaveLength(PATH_ALIASES.length)
  })

  test("the package name is the shell's", () => {
    const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'desktop/package.json'), 'utf8'))
    expect(manifest.name).toBe(DESKTOP_PACKAGE)
  })
})

describe("the repository's config turns it on", () => {
  const eslint = new ESLint({ cwd: REPO_ROOT })
  const levelOf = async (path: string): Promise<unknown> => {
    const resolved = (await eslint.calculateConfigForFile(join(REPO_ROOT, path))) as {
      readonly rules?: Readonly<Record<string, readonly unknown[]>>
    }
    return resolved.rules?.['sovrium/no-desktop-import']?.[0]
  }

  test.each([
    'src/index.ts',
    'src/domain/models/app/index.ts',
    'src/application/ports/services/computer-host.ts',
    'src/infrastructure/computer/computer-host-live.ts',
    'src/infrastructure/computer/computer-host-macos.test.ts',
    'src/presentation/islands/questionnaire-island.tsx',
    'src/cli/index.ts',
  ])('as an error, for %s', async (path) => {
    expect(await levelOf(path)).toBe(2)
  })
})
