/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdtempSync, realpathSync } from 'node:fs'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, describe, beforeAll, afterAll } from 'bun:test'
import {
  collectConfigGraphFiles,
  loadSchemaFromFile,
  loadSchemaGraphFromFile,
  loadSchemaFromTsFile,
  fileExists,
  readFileContent,
} from './file-loader'

// A private temp directory, never a folder inside `src/`: the unit suite runs files
// on parallel workers, and a fixture tree that appears and vanishes under the
// source tree is read half-written by any gate test walking `src/` at that moment.
// `realpath` because macOS's `/var` is a symlink and one assertion compares paths.
const TEST_DIR = realpathSync(mkdtempSync(join(tmpdir(), 'sovrium-file-loader-')))
const TEST_JSON_FILE = join(TEST_DIR, 'test-schema.json')
const TEST_YAML_FILE = join(TEST_DIR, 'test-schema.yaml')
const TEST_YML_FILE = join(TEST_DIR, 'test-schema.yml')
const TEST_TS_FILE = join(TEST_DIR, 'test-schema.ts')
const TEST_TS_NO_DEFAULT_FILE = join(TEST_DIR, 'test-schema-no-default.ts')
const TEST_TS_NON_OBJECT_FILE = join(TEST_DIR, 'test-schema-non-object.ts')
const TEST_UNSUPPORTED_FILE = join(TEST_DIR, 'test-schema.txt')
const NONEXISTENT_FILE = join(TEST_DIR, 'nonexistent.json')

const validSchema = {
  name: 'Test App',
  description: 'Test description',
  design: { colors: { primary: '#000' } },
  pages: [],
}

/**
 * A `.ts` root importing a module that itself imports a leaf: the shape every
 * shipped app uses, and the one a plain `import()` cannot reload.
 */
const writeTsGraph = async (dir: string, heroText: string): Promise<void> => {
  await mkdir(join(dir, 'config', 'copy'), { recursive: true })
  await writeFile(
    join(dir, 'app.ts'),
    "import pages from './config/pages'\n\nexport default { name: 'graph-app', pages }\n"
  )
  await writeFile(
    join(dir, 'config', 'pages.ts'),
    "import { heroText } from './copy/hero'\n\nexport default [{ name: 'home', path: '/', components: [{ type: 'text', content: heroText }] }]\n"
  )
  await writeFile(join(dir, 'config', 'copy', 'hero.ts'), `export const heroText = '${heroText}'\n`)
}

/** `repo/brand-kit/tokens.ts`, `repo/drafts/tokens.ts`, and `repo/apps/crm/`. */
const writeMonorepo = async (): Promise<string> => {
  const repo = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-shared-ts-')))
  await mkdir(join(repo, 'brand-kit'), { recursive: true })
  await mkdir(join(repo, 'drafts'), { recursive: true })
  await mkdir(join(repo, 'apps', 'crm'), { recursive: true })
  const tokens = "export const colors = { primary: '#1d4ed8' }\n"
  await writeFile(join(repo, 'brand-kit', 'tokens.ts'), tokens)
  await writeFile(join(repo, 'drafts', 'tokens.ts'), tokens)
  return repo
}

const appTs = (from: string): string =>
  `import { colors } from '${from}'\n\n` +
  "export default { name: 'crm', sharedFolders: ['../../brand-kit'], design: { colors } }\n"

describe('file-loader', () => {
  beforeAll(async () => {
    // Create test directory
    await mkdir(TEST_DIR, { recursive: true })

    // Create test JSON file
    await writeFile(TEST_JSON_FILE, JSON.stringify(validSchema, null, 2))

    // Create test YAML file (.yaml)
    const yamlContent = `name: Test App
description: Test description
design:
  colors:
    primary: '#000'
pages: []`
    await writeFile(TEST_YAML_FILE, yamlContent)

    // Create test YAML file (.yml)
    await writeFile(TEST_YML_FILE, yamlContent)

    // Create test TypeScript config file with a valid default export
    await writeFile(
      TEST_TS_FILE,
      `export default {
  name: 'Test App',
  description: 'Test description',
  design: { colors: { primary: '#000' } },
  pages: [],
}
`
    )

    // Create a TypeScript file with NO default export (named export only)
    await writeFile(TEST_TS_NO_DEFAULT_FILE, `export const config = { name: 'Test App' }\n`)

    // Create a TypeScript file whose default export is not an object
    await writeFile(TEST_TS_NON_OBJECT_FILE, `export default 42\n`)

    // Create unsupported file
    await writeFile(TEST_UNSUPPORTED_FILE, 'This is not a valid format')
  })

  afterAll(async () => {
    // Clean up test directory
    await rm(TEST_DIR, { recursive: true, force: true })
  })

  describe('loadSchemaFromFile', () => {
    test('loads and parses JSON file successfully', async () => {
      const schema = await loadSchemaFromFile(TEST_JSON_FILE)

      expect(schema.name).toBe('Test App')
      expect(schema.description).toBe('Test description')
      expect(schema.design).toEqual({ colors: { primary: '#000' } })
      expect(schema.pages).toEqual([])
    })

    test('loads and parses YAML file with .yaml extension', async () => {
      const schema = await loadSchemaFromFile(TEST_YAML_FILE)

      expect(schema.name).toBe('Test App')
      expect(schema.description).toBe('Test description')
      expect(schema.design).toEqual({ colors: { primary: '#000' } })
      expect(schema.pages).toEqual([])
    })

    test('loads and parses YAML file with .yml extension', async () => {
      const schema = await loadSchemaFromFile(TEST_YML_FILE)

      expect(schema.name).toBe('Test App')
      expect(schema.description).toBe('Test description')
      expect(schema.design).toEqual({ colors: { primary: '#000' } })
      expect(schema.pages).toEqual([])
    })

    test('throws error when file does not exist', async () => {
      expect(async () => {
        await loadSchemaFromFile(NONEXISTENT_FILE)
      }).toThrow('File not found')
    })

    test('throws error for unsupported file format', async () => {
      expect(async () => {
        await loadSchemaFromFile(TEST_UNSUPPORTED_FILE)
      }).toThrow('Unsupported file format: .txt')
    })

    test('routes .ts files to the TypeScript loader and returns the default export', async () => {
      const schema = await loadSchemaFromFile(TEST_TS_FILE)

      expect(schema.name).toBe('Test App')
      expect(schema.description).toBe('Test description')
      expect(schema.design).toEqual({ colors: { primary: '#000' } })
      expect(schema.pages).toEqual([])
    })
  })

  describe('loadSchemaFromTsFile', () => {
    test('loads a .ts config from its default export', async () => {
      const schema = await loadSchemaFromTsFile(TEST_TS_FILE)

      expect(schema.name).toBe('Test App')
      expect(schema.description).toBe('Test description')
      expect(schema.design).toEqual({ colors: { primary: '#000' } })
      expect(schema.pages).toEqual([])
    })

    test('throws when the .ts file has no default export', async () => {
      await expect(loadSchemaFromTsFile(TEST_TS_NO_DEFAULT_FILE)).rejects.toThrow(
        'must have a default export'
      )
    })

    test('throws when the default export is not an object', async () => {
      await expect(loadSchemaFromTsFile(TEST_TS_NON_OBJECT_FILE)).rejects.toThrow(
        'must have a default export'
      )
    })
  })

  describe('loadSchemaGraphFromFile', () => {
    test('returns a .ts config with every module of its import graph', async () => {
      // `Bun.build` reports REAL paths, so the temp dir must be canonical (macOS symlinks /var → /private/var).
      const dir = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-ts-graph-')))
      try {
        await writeTsGraph(dir, 'first edition')

        const graph = await loadSchemaGraphFromFile(join(dir, 'app.ts'))

        expect(graph.config.name).toBe('graph-app')
        expect([...graph.files].sort()).toEqual(
          [
            join(dir, 'app.ts'),
            join(dir, 'config', 'pages.ts'),
            join(dir, 'config', 'copy', 'hero.ts'),
          ].sort()
        )
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    })

    test('evaluates a .ts graph FRESH: an edit two levels down is seen on the next load', async () => {
      // `Bun.build` reports REAL paths, so the temp dir must be canonical (macOS symlinks /var → /private/var).
      const dir = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-ts-graph-')))
      try {
        await writeTsGraph(dir, 'first edition')
        const first = await loadSchemaGraphFromFile(join(dir, 'app.ts'))

        await writeFile(
          join(dir, 'config', 'copy', 'hero.ts'),
          "export const heroText = 'second edition'\n"
        )
        const second = await loadSchemaGraphFromFile(join(dir, 'app.ts'))

        const heroOf = (config: { readonly pages?: unknown }): unknown =>
          (config.pages as ReadonlyArray<{ components: ReadonlyArray<{ content: string }> }>)[0]
            ?.components[0]?.content
        expect(heroOf(first.config)).toBe('first edition')
        expect(heroOf(second.config)).toBe('second edition')
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    })

    test('refuses a .ts graph whose default export is not an object', async () => {
      await expect(loadSchemaGraphFromFile(TEST_TS_NON_OBJECT_FILE)).rejects.toThrow(
        'must have a default export'
      )
    })

    test('returns a YAML config with its root and every $ref-ed file, nested ones included', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'sovrium-yaml-graph-'))
      try {
        await mkdir(join(dir, 'pages'), { recursive: true })
        await writeFile(
          join(dir, 'app.yaml'),
          'name: yaml-graph-app\npages:\n  $ref: ./pages.yaml\n'
        )
        await writeFile(join(dir, 'pages.yaml'), '- $ref: ./pages/home.yaml\n')
        await writeFile(join(dir, 'pages', 'home.yaml'), 'name: home\npath: /\ncomponents: []\n')

        const graph = await loadSchemaGraphFromFile(join(dir, 'app.yaml'))

        expect(graph.config).toEqual({
          name: 'yaml-graph-app',
          pages: [{ name: 'home', path: '/', components: [] }],
        })
        expect(graph.files).toEqual([
          join(dir, 'app.yaml'),
          join(dir, 'pages.yaml'),
          join(dir, 'pages', 'home.yaml'),
        ])
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    })
  })

  describe('collectConfigGraphFiles', () => {
    test('lists a single-file YAML config as its root alone', async () => {
      expect(await collectConfigGraphFiles(TEST_YAML_FILE)).toEqual([TEST_YAML_FILE])
    })

    test('lists a .ts import graph without evaluating it', async () => {
      const dir = await realpath(await mkdtemp(join(tmpdir(), 'sovrium-ts-scan-')))
      try {
        await mkdir(join(dir, 'config'), { recursive: true })
        await writeFile(
          join(dir, 'app.ts'),
          "import pages from './config/pages'\n\nexport default { name: 'scan-app', pages }\n"
        )
        await writeFile(join(dir, 'config', 'pages.ts'), 'export default []\n')

        const files = await collectConfigGraphFiles(join(dir, 'app.ts'))

        expect([...files].sort()).toEqual(
          [join(dir, 'app.ts'), join(dir, 'config', 'pages.ts')].sort()
        )
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    })

    test('throws when the file does not exist', async () => {
      await expect(collectConfigGraphFiles(NONEXISTENT_FILE)).rejects.toThrow('File not found')
    })
  })

  describe('fileExists', () => {
    test('returns true when file exists', async () => {
      const exists = await fileExists(TEST_JSON_FILE)
      expect(exists).toBe(true)
    })

    test('returns false when file does not exist', async () => {
      const exists = await fileExists(NONEXISTENT_FILE)
      expect(exists).toBe(false)
    })
  })

  describe('shared folders', () => {
    test('an app.ts may import from a listed folder, and from nowhere else outside the app', async () => {
      const repo = await writeMonorepo()
      const configPath = join(repo, 'apps', 'crm', 'app.ts')
      try {
        await writeFile(configPath, appTs('../../brand-kit/tokens'))
        const graph = await loadSchemaGraphFromFile(configPath)
        expect(graph.files).toContain(join(repo, 'brand-kit', 'tokens.ts'))

        await writeFile(configPath, appTs('../../drafts/tokens'))
        await expect(loadSchemaGraphFromFile(configPath)).rejects.toThrow(
          `${join(repo, 'drafts', 'tokens.ts')} is outside the app's folder`
        )
      } finally {
        await rm(repo, { recursive: true, force: true })
      }
    })

    test('a YAML $ref through a listed folder resolves, and the list is checked on load', async () => {
      const repo = await writeMonorepo()
      const configPath = join(repo, 'apps', 'crm', 'app.yaml')
      try {
        await writeFile(join(repo, 'brand-kit', 'design.yaml'), 'colors:\n  primary: "#1d4ed8"\n')
        await writeFile(
          configPath,
          'name: crm\nsharedFolders:\n  - ../../brand-kit\ndesign:\n  $ref: ../../brand-kit/design.yaml\n'
        )
        const graph = await loadSchemaGraphFromFile(configPath)
        expect(graph.files).toEqual([configPath, join(repo, 'brand-kit', 'design.yaml')])

        await writeFile(configPath, 'name: crm\nsharedFolders:\n  - ../../brand-kitt\n')
        await expect(loadSchemaFromFile(configPath)).rejects.toThrow(
          '"../../brand-kitt" does not exist'
        )
      } finally {
        await rm(repo, { recursive: true, force: true })
      }
    })

    test('a root that is a $ref cannot take sharedFolders from the partial it names', async () => {
      const repo = await writeMonorepo()
      const configPath = join(repo, 'apps', 'crm', 'app.yaml')
      try {
        await writeFile(
          join(repo, 'brand-kit', 'base.yaml'),
          'name: crm\nsharedFolders:\n  - ../drafts\n'
        )
        await writeFile(configPath, '$ref: ../../brand-kit/base.yaml\n')
        await expect(loadSchemaFromFile(configPath)).rejects.toThrow(
          'sharedFolders in ' + configPath + ' is reached through a $ref'
        )
        await expect(loadSchemaGraphFromFile(configPath)).rejects.toThrow('reached through a $ref')
      } finally {
        await rm(repo, { recursive: true, force: true })
      }
    })

    test('a link inside a listed folder that points out of it is refused by where it lands', async () => {
      const repo = await writeMonorepo()
      const configPath = join(repo, 'apps', 'crm', 'app.yaml')
      try {
        await writeFile(join(repo, 'drafts', 'design.yaml'), 'colors:\n  primary: "#000000"\n')
        await symlink(join(repo, 'drafts', 'design.yaml'), join(repo, 'brand-kit', 'design.yaml'))
        await writeFile(
          configPath,
          'name: crm\nsharedFolders:\n  - ../../brand-kit\ndesign:\n  $ref: ../../brand-kit/design.yaml\n'
        )
        await expect(loadSchemaFromFile(configPath)).rejects.toThrow(
          `${join(repo, 'drafts', 'design.yaml')} is outside the app's folder`
        )
      } finally {
        await rm(repo, { recursive: true, force: true })
      }
    })

    test("a sibling whose name starts with a listed folder's name is outside it", async () => {
      const repo = await writeMonorepo()
      const configPath = join(repo, 'apps', 'crm', 'app.yaml')
      try {
        await mkdir(join(repo, 'brand-kit-evil'), { recursive: true })
        await writeFile(join(repo, 'brand-kit-evil', 'design.yaml'), 'colors: {}\n')
        await writeFile(
          configPath,
          'name: crm\nsharedFolders:\n  - ../../brand-kit\ndesign:\n  $ref: ../../brand-kit/../brand-kit-evil/design.yaml\n'
        )
        await expect(loadSchemaFromFile(configPath)).rejects.toThrow('is outside the app')
      } finally {
        await rm(repo, { recursive: true, force: true })
      }
    })

    test('a listed folder named like a folder the app holds under shared/ is refused', async () => {
      const repo = await writeMonorepo()
      const configPath = join(repo, 'apps', 'crm', 'app.yaml')
      try {
        await mkdir(join(repo, 'apps', 'crm', 'shared', 'brand-kit'), { recursive: true })
        await writeFile(configPath, 'name: crm\nsharedFolders:\n  - ../../brand-kit\n')
        await expect(loadSchemaFromFile(configPath)).rejects.toThrow(
          'the app holds its own folder shared/brand-kit'
        )
      } finally {
        await rm(repo, { recursive: true, force: true })
      }
    })
  })

  describe('readFileContent', () => {
    test('returns file content as text', async () => {
      const content = await readFileContent(TEST_JSON_FILE)

      expect(typeof content).toBe('string')
      expect(content).toContain('Test App')
      expect(content).toContain('Test description')
    })

    test('returns YAML content as text', async () => {
      const content = await readFileContent(TEST_YAML_FILE)

      expect(typeof content).toBe('string')
      expect(content).toContain('name: Test App')
      expect(content).toContain('description: Test description')
    })
  })
})
