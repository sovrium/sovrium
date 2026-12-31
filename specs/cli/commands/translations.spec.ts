/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, expect } from '@playwright/test'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'

/**
 * E2E Tests for `sovrium translations check` and `sovrium translations lock`
 *
 * User Story: US-CLI-COMMANDS-TRANSLATIONS
 * Source: docs/user-stories/as-developer/cli/commands/translations.md
 *
 * Two read-only aids around the author's own AI client: `check` lists what is
 * missing, stale since the lock, or breaking the glossary or the terms never
 * translated; `lock` records each translated key's source text beside the
 * config. Neither writes the configuration, and neither calls a provider.
 */

/** The JSON report `check --json` prints. */
interface CheckReport {
  readonly source: string
  readonly languages: Readonly<
    Record<
      string,
      {
        readonly missing: readonly string[]
        readonly stale: readonly string[]
        readonly glossary: readonly { key: string; term: string; expected: string }[]
        readonly excluded: readonly { key: string; term: string }[]
      }
    >
  >
}

/**
 * A two-language product site: three English keys, two of them translated in
 * French, a glossary entry for "workspace" and the product's own name never
 * translated. `french` lets a criterion write its own French values.
 */
const siteConfig = (
  english: Readonly<Record<string, string>> = {},
  french: Readonly<Record<string, string>> = {}
) => ({
  name: 'lumen-site',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', label: 'English' },
      { code: 'fr', label: 'Français' },
    ],
    translation: {
      formality: 'informal',
      glossary: [{ term: 'workspace', translations: { fr: 'espace de travail' } }],
      exclude: ['Lumen'],
    },
    translations: {
      en: {
        'hero.title': 'Your workspace, your rules',
        'hero.cta': 'Try Lumen free',
        'pricing.title': 'Simple pricing',
        ...english,
      },
      fr: {
        'hero.title': 'Ton espace de travail, tes règles',
        'hero.cta': 'Essaie Lumen gratuitement',
        ...french,
      },
    },
  },
})

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')

/** Run `sovrium translations <args>` on the config at `configPath`. */
const translations = (subcommand: string, configPath: string, flags: readonly string[] = []) =>
  captureCliCommand('translations', [subcommand, configPath, ...flags])

/** `check --json`, parsed. */
async function checkJson(configPath: string): Promise<CheckReport> {
  const { exitCode, stdout, stderr } = await translations('check', configPath, ['--json'])
  expect(exitCode, stderr).toBe(0)
  return JSON.parse(stdout) as CheckReport
}

/**
 * CLI-TRANSLATIONS-001: `check` lists the French key that is missing, exits
 * 0, exits 1 under `--strict`, and leaves the config's bytes as they were.
 */
async function expectCheckListsMissingKeys(configPath: string): Promise<void> {
  const before = await readFile(configPath, 'utf8')

  // WHEN: the developer checks the translations
  const check = await translations('check', configPath)

  // THEN: the French key with no value is named, and the check succeeds
  expect(check.exitCode, check.stderr).toBe(0)
  expect(check.stdout).toContain('fr')
  expect(check.stdout).toContain('pricing.title')
  expect(check.stdout).not.toContain('hero.title')

  // WHEN: the same check runs strictly, as a release script would
  const strict = await translations('check', configPath, ['--strict'])

  // THEN: it fails, naming the same key
  expect(strict.exitCode).toBe(1)
  expect(`${strict.stdout}\n${strict.stderr}`).toContain('pricing.title')

  // AND: the configuration was not touched
  expect(await readFile(configPath, 'utf8')).toBe(before)
}

/**
 * CLI-TRANSLATIONS-002: `lock` records each translated key's English text
 * beside the config; once an English text changes, `check` reports it stale.
 */
async function expectLockThenStale(configPath: string): Promise<void> {
  // WHEN: the developer locks the reviewed translations
  const lock = await translations('lock', configPath)
  expect(lock.exitCode, lock.stderr).toBe(0)

  // THEN: the lock beside the config holds the source text's digest of each translated key
  const lockFile = JSON.parse(
    await readFile(join(dirname(configPath), 'translations.lock.json'), 'utf8')
  ) as { readonly languages: Readonly<Record<string, Readonly<Record<string, string>>>> }
  expect(lockFile.languages['fr']).toEqual({
    'hero.title': sha256('Your workspace, your rules'),
    'hero.cta': sha256('Try Lumen free'),
  })

  // AND: nothing is stale yet (control)
  expect((await checkJson(configPath)).languages['fr']?.stale).toEqual([])

  // WHEN: the English call to action changes after the lock
  await writeFile(
    configPath,
    JSON.stringify(siteConfig({ 'hero.cta': 'Start with Lumen, free for a month' })),
    'utf8'
  )

  // THEN: check reports that key stale, and only it
  expect((await checkJson(configPath)).languages['fr']?.stale).toEqual(['hero.cta'])
}

/**
 * CLI-TRANSLATIONS-003: a French title that leaves out the glossary's
 * "espace de travail" and a call to action that renames Lumen are each named.
 */
async function expectGlossaryAndExclusionsReported(configPath: string): Promise<void> {
  // WHEN: the developer checks French values that break the glossary and an excluded term
  const report = await checkJson(configPath)

  // THEN: each is reported with its key, its term and what it must be
  expect(report.languages['fr']?.glossary).toEqual([
    { key: 'hero.title', term: 'workspace', expected: 'espace de travail' },
  ])
  expect(report.languages['fr']?.excluded).toEqual([{ key: 'hero.cta', term: 'Lumen' }])
}

/** CLI-TRANSLATIONS-004: the whole report is one JSON object, per language. */
async function expectJsonReport(configPath: string): Promise<void> {
  // WHEN: the developer asks for the report as JSON
  const report = await checkJson(configPath)

  // THEN: it names the source language, and the French findings in four lists
  expect(report).toEqual({
    source: 'en',
    languages: {
      fr: { missing: ['pricing.title'], stale: [], glossary: [], excluded: [] },
    },
  })
}

/**
 * CLI-TRANSLATIONS-005: a link at `translations.lock.json` pointing at a file
 * in another directory is replaced by the lock, and nothing is written where
 * it pointed.
 */
async function expectLockReplacesALinkAndNeverWritesItsTarget(configPath: string): Promise<void> {
  // GIVEN: a link named as the lock, pointing at a file of another directory not yet written
  const elsewhere = await mkdtemp(join(tmpdir(), 'sovrium-lock-target-'))
  const target = join(elsewhere, 'shared-translations.lock.json')
  const lockPath = join(dirname(configPath), 'translations.lock.json')
  await symlink(target, lockPath)
  try {
    // WHEN: the developer locks the translations
    const lock = await translations('lock', configPath)

    // THEN: the lock succeeds (control), and nothing is written where the link pointed
    expect(lock.exitCode, lock.stderr).toBe(0)
    expect(await readdir(elsewhere)).toEqual([])

    // AND: the lock's name now holds the lock itself, as a file, not a link
    expect((await lstat(lockPath)).isSymbolicLink()).toBe(false)
    const lockFile = JSON.parse(await readFile(lockPath, 'utf8')) as {
      readonly languages: Readonly<Record<string, Readonly<Record<string, string>>>>
    }
    expect(lockFile.languages['fr']?.['hero.cta']).toBe(sha256('Try Lumen free'))
  } finally {
    await rm(elsewhere, { recursive: true, force: true })
  }
}

/**
 * CLI-TRANSLATIONS-006: a directory standing at `translations.lock.json` is
 * not replaced: `lock` refuses in plain words, leaves the directory and its
 * contents as they were, and leaves no temporary file behind.
 */
async function expectLockRefusesADirectoryAtItsName(configPath: string): Promise<void> {
  // GIVEN: a directory named as the lock, holding a file of the author's
  const projectDir = dirname(configPath)
  const lockPath = join(projectDir, 'translations.lock.json')
  await mkdir(lockPath)
  await writeFile(join(lockPath, 'notes.txt'), 'French review notes\n')
  try {
    // WHEN: the developer locks the translations
    const lock = await translations('lock', configPath)

    // THEN: it is refused in plain words, with exit code 1, and no crash report
    expect(lock.exitCode).toBe(1)
    const said = `${lock.stdout}\n${lock.stderr}`
    expect(said).toContain(`${lockPath} is a directory, so the lock cannot be written there.`)
    expect(said).toContain(
      "Move or remove that directory, then run 'sovrium translations lock' again."
    )
    expect(said).not.toContain('Unexpected failure')

    // AND: the directory and its file are as they were, and no temporary lock is left
    expect((await lstat(lockPath)).isDirectory()).toBe(true)
    expect(await readFile(join(lockPath, 'notes.txt'), 'utf8')).toBe('French review notes\n')
    expect((await readdir(projectDir)).filter((name) => name.endsWith('.tmp'))).toEqual([])
  } finally {
    await rm(lockPath, { recursive: true, force: true })
  }
}

/** A config file of `config` for the length of `body`, removed afterwards. */
async function withConfig(
  config: Record<string, unknown>,
  body: (configPath: string) => Promise<void>
): Promise<void> {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    await body(configPath)
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

test.describe('US-CLI-COMMANDS-TRANSLATIONS: sovrium translations', () => {
  test(
    'CLI-TRANSLATIONS-001: `check` lists the keys missing in each target language, exits 0, exits 1 under `--strict`, and leaves the configuration’s bytes unchanged',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a site whose French dictionary lacks the pricing title
      await withConfig(siteConfig(), async (configPath) => {
        // WHEN: the developer checks, then checks strictly
        // THEN: the missing key is listed, strictly too, and nothing is written
        await expectCheckListsMissingKeys(configPath)
      })
    }
  )

  test(
    'CLI-TRANSLATIONS-002: `lock` records the source text of every translated key beside the config, and `check` then reports a key whose source text changed since as stale',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a site whose French translations were just reviewed
      await withConfig(siteConfig(), async (configPath) => {
        // WHEN: the developer locks, then changes an English text
        // THEN: a later check reports that key stale
        await expectLockThenStale(configPath)
      })
    }
  )

  test(
    'CLI-TRANSLATIONS-003: `check` reports a value that leaves out a glossary term’s translation and a value that changes an excluded term, each naming the key and the term',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: French values that drop "espace de travail" and rename Lumen
      const broken = siteConfig(
        {},
        { 'hero.title': 'Ton espace, tes règles', 'hero.cta': 'Essaie Lumière gratuitement' }
      )
      await withConfig(broken, async (configPath) => {
        // WHEN: the developer checks
        // THEN: both are reported
        await expectGlossaryAndExclusionsReported(configPath)
      })
    }
  )

  test(
    'CLI-TRANSLATIONS-004: `check --json` prints the report as one JSON object, per target language',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: the site, with one French key missing and nothing else wrong
      await withConfig(siteConfig(), async (configPath) => {
        // WHEN: the developer asks for JSON
        // THEN: the report is the one object
        await expectJsonReport(configPath)
      })
    }
  )

  test(
    'CLI-TRANSLATIONS-005: `lock` replaces a link at translations.lock.json with the lock and never writes the link’s target',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a site whose lock name is a link to a file outside the project
      await withConfig(siteConfig(), async (configPath) => {
        // WHEN: the developer locks
        // THEN: the link is replaced by the lock, and its target is untouched
        await expectLockReplacesALinkAndNeverWritesItsTarget(configPath)
      })
    }
  )

  test(
    'CLI-TRANSLATIONS-006: `lock` refuses in plain words, exit code 1, when a directory stands at translations.lock.json, and leaves it as it was',
    { tag: ['@spec', '@domain:cli'] },
    async () => {
      // GIVEN: a site whose lock name is taken by a directory of the author's
      await withConfig(siteConfig(), async (configPath) => {
        // WHEN: the developer locks
        // THEN: the command refuses, naming the directory and what to do, and touches nothing
        await expectLockRefusesADirectoryAtItsName(configPath)
      })
    }
  )

  test(
    'CLI-TRANSLATIONS-REGRESSION: a developer finds a missing and a broken translation, fixes them, locks, changes an English text and finds it stale',
    { tag: ['@regression', '@domain:cli'] },
    async () => {
      await test.step('CLI-TRANSLATIONS-003: a broken glossary term and a renamed name are found', async () => {
        const broken = siteConfig(
          {},
          { 'hero.title': 'Ton espace, tes règles', 'hero.cta': 'Essaie Lumière gratuitement' }
        )
        await withConfig(broken, expectGlossaryAndExclusionsReported)
      })

      await withConfig(siteConfig(), async (configPath) => {
        await test.step('CLI-TRANSLATIONS-001: the missing key is listed', async () => {
          await expectCheckListsMissingKeys(configPath)
        })

        await test.step('CLI-TRANSLATIONS-004: the report reads as JSON', async () => {
          await expectJsonReport(configPath)
        })

        await test.step('CLI-TRANSLATIONS-002: a lock, then a stale key', async () => {
          await expectLockThenStale(configPath)
        })
      })

      await test.step('CLI-TRANSLATIONS-005: a lock replaces a link, never its target', async () => {
        await withConfig(siteConfig(), expectLockReplacesALinkAndNeverWritesItsTarget)
      })

      await test.step('CLI-TRANSLATIONS-006: a directory at the lock name is refused', async () => {
        await withConfig(siteConfig(), expectLockRefusesADirectoryAtItsName)
      })
    }
  )
})
