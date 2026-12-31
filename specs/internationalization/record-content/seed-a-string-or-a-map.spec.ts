/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import { SqliteTestManager } from '@/specs/fixtures/database'

/**
 * E2E specs for seeding a translatable field with a string or with a value per
 * language, and for `sovrium validate` catching a seed that names a language
 * the app does not declare.
 *
 * Source story: docs/user-stories/as-developer/internationalization/record-content.md
 *   → US-I18N-RECORD-CONTENT-005
 * Schema: src/domain/models/app/tables/fields/field-types/text/single-line-text-field.ts
 *         (`TranslatableOptionSchema`)
 *
 * Named after its story, as the story-to-spec mapping expects. Both criteria run the CLI
 * against a throwaway SQLite project and boot no server of their own; the CLI is a child
 * process, so the file stays in-process.
 */

test.use({ serverMode: 'inprocess' })

/** The app's languages, in the YAML a project's `app.yaml` carries. */
const LANGUAGES_YAML = `languages:
  default: en
  supported:
    - code: en
      label: English
    - code: fr
      label: Français
`

/** A seedable catalogue project: a SKU and a translatable name. */
const PROJECT_APP_YAML = `name: atelier-lin-seed
${LANGUAGES_YAML}tables:
  - id: 1
    name: products
    fields:
      - id: 1
        name: sku
        type: single-line-text
        required: true
      - id: 2
        name: name
        type: single-line-text
        translatable: true
`

/** One product seeded with a string, one with a map. */
const PRODUCTS_SEED = `records:
  - key: shirt
    fields:
      sku: LIN-001
      name: Linen shirt
  - key: trousers
    fields:
      sku: LIN-002
      name:
        en: Linen trousers
        fr: Pantalon en lin
`

/** The same seed with a German name, which the project does not declare. */
const PRODUCTS_SEED_WITH_GERMAN = `records:
  - key: shirt
    fields:
      sku: LIN-001
      name:
        en: Linen shirt
        de: Leinenhemd
`

/** A throwaway project directory with its own SQLite database. */
interface Project {
  readonly configPath: string
  readonly db: SqliteTestManager
  readonly env: Record<string, string>
  readonly dispose: () => Promise<void>
}

/** Write the catalogue project with `seed` as its products seed file. */
async function makeProject(seed: string): Promise<Project> {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-record-content-seed-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, PROJECT_APP_YAML, 'utf-8')
  await mkdir(join(dir, 'seed'), { recursive: true })
  await writeFile(join(dir, 'seed', 'products.yaml'), seed, 'utf-8')
  const dataDir = join(dir, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const dbPath = join(dataDir, 'database.db')
  return {
    configPath,
    db: new SqliteTestManager(dbPath),
    env: {
      DATABASE_URL: `file:${dbPath}`,
      SOVRIUM_DATA_DIR: dataDir,
      AUTH_SECRET: 'spec-auth-secret-at-least-16-chars',
    },
    dispose: () => rm(dir, { recursive: true, force: true }),
  }
}

/** Parse a stored map, or return the stored text when it is not one. */
const parsed = (raw: unknown): unknown => {
  if (typeof raw !== 'string') return raw
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

/** APP-I18N-RECORD-CONTENT-011: a seed string fills the default language, a map each language. */
async function expectSeedFillsLanguages(): Promise<void> {
  const project = await makeProject(PRODUCTS_SEED)
  try {
    // WHEN: the project is seeded
    const run = await captureCliCommand('seed', [project.configPath], { env: project.env })
    expect(run.exitCode, `${run.stdout}\n${run.stderr}`).toBe(0)

    // THEN: the string became the English value, the map both languages
    const rows = (await project.db.executeQuery(`SELECT sku, name FROM products ORDER BY sku`))
      .rows as Array<{ sku: string; name: unknown }>
    expect(rows.map((row) => [row.sku, parsed(row.name)])).toEqual([
      ['LIN-001', { en: 'Linen shirt' }],
      ['LIN-002', { en: 'Linen trousers', fr: 'Pantalon en lin' }],
    ])
  } finally {
    await project.dispose()
  }
}

/** APP-I18N-RECORD-CONTENT-012: `sovrium validate` refuses a seed map naming an undeclared language. */
async function expectValidateRefusesUndeclaredSeedLanguage(): Promise<void> {
  const sound = await makeProject(PRODUCTS_SEED)
  const german = await makeProject(PRODUCTS_SEED_WITH_GERMAN)
  try {
    // WHEN: the sound project and the German one are validated
    const control = await captureCliCommand('validate', [sound.configPath])
    const refused = await captureCliCommand('validate', [german.configPath])

    // THEN: the sound project validates (CONTROL: maps and strings are both accepted)
    expect(control.exitCode, `${control.stdout}\n${control.stderr}`).toBe(0)

    // AND: the German one is refused, naming the file, the field and the language
    expect(refused.exitCode).not.toBe(0)
    const output = `${refused.stdout}\n${refused.stderr}`
    expect(output).toContain('products.yaml')
    expect(output).toMatch(/\bname\b/)
    expect(output).toMatch(/\bde\b/)
  } finally {
    await sound.dispose()
    await german.dispose()
  }
}

test.describe('US-I18N-RECORD-CONTENT-005: Seed a string or a map', () => {
  test(
    'APP-I18N-RECORD-CONTENT-011: a seed value written as a string fills the default language, and one written as a map fills each language it names',
    { tag: ['@spec', '@domain:internationalization'] },
    async () => {
      // GIVEN: a project seeding one product with a string name and one with a map
      // WHEN: it is seeded
      // THEN: the string is the English value and the map both languages
      await expectSeedFillsLanguages()
    }
  )

  test(
    'APP-I18N-RECORD-CONTENT-012: sovrium validate refuses a seed file whose map names an undeclared language, naming the file, the field and the language',
    { tag: ['@spec', '@domain:internationalization'] },
    async () => {
      // GIVEN: a sound project, and the same project seeding a German name
      // WHEN: each is validated
      // THEN: the first validates and the second is refused, naming products.yaml, name and de
      await expectValidateRefusesUndeclaredSeedLanguage()
    }
  )
})

test.describe('US-I18N-RECORD-CONTENT-005: Seed a string or a map — regression', () => {
  test(
    'APP-I18N-RECORD-CONTENT-SEED-REGRESSION: a catalogue project is validated, then seeded with strings and maps',
    { tag: ['@regression', '@domain:internationalization'] },
    async () => {
      await test.step('APP-I18N-RECORD-CONTENT-012: validate refuses an undeclared seed language', async () => {
        await expectValidateRefusesUndeclaredSeedLanguage()
      })

      await test.step('APP-I18N-RECORD-CONTENT-011: a seed fills each language', async () => {
        await expectSeedFillsLanguages()
      })
    }
  )
})
