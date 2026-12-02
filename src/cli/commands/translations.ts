/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium translations check [config] [--to <lang>...] [--json] [--strict]`
 * `sovrium translations lock [config] [--to <lang>...]`
 *
 * Two read-only aids around the author's own AI client. `check` reports, per
 * target language, the keys of `languages.translations` that are missing,
 * stale since the lock, or breaking the glossary or a term never translated.
 * `lock` writes `translations.lock.json` beside the config: the sha256 of the
 * default-language text of each translated key. It writes a new file beside
 * it and renames that over the lock's name, so a link at that name is
 * replaced by the lock and whatever it pointed at is never written.
 *
 * Neither writes the configuration, and neither calls an AI provider or the
 * network: this module imports no AI service and no outbound client. The
 * translating is the author's, with her own client.
 */

import { lstat, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { defineFlags, flag } from '@/cli/runtime/flag-schema'
import { refuseCommand, stopCommand, withFlagsAsync } from '@/cli/runtime/run-command'
import {
  checkTranslations,
  findingCount,
  lockTranslations,
  parseTranslationsLock,
  type LanguageTranslationFindings,
  type TranslationsInput,
  type TranslationsLock,
  type TranslationsReport,
} from '@/domain/models/app/languages/translations-check-service'
import { printLine, printStderr } from '@/infrastructure/logging/cli-output'
import { loadConfigForValidationWithSources, validateParsedConfig } from './validate'
import { discoverValidationConfig } from './validate-report'
import type { Languages } from '@/domain/models/app/languages'

/** The lock's file name, beside the config file. */
export const TRANSLATIONS_LOCK_FILE = 'translations.lock.json'

const USAGE = [
  'Usage:',
  '  sovrium translations check [config] [--to <lang>...] [--json] [--strict]',
  '  sovrium translations lock [config] [--to <lang>...]',
].join('\n')

/** The flags `sovrium translations` reads. */
export const translationsFlags = defineFlags({
  to: flag.values('--to'),
  json: flag.switch('--json'),
  strict: flag.switch('--strict'),
})

/** The config's languages once it validates, or the command stops as `sovrium validate` would. */
const validatedLanguages = async (configPath: string): Promise<Languages> => {
  const { parsed, refSources } = await loadConfigForValidationWithSources(configPath)
  const outcome = await validateParsedConfig(parsed, refSources, resolve(configPath))
  if (!outcome.valid)
    return stopCommand(1, `Error: Validation failed.\n\n${outcome.report.join('\n')}`)
  const { languages } = parsed as { readonly languages?: Languages }
  if (languages === undefined)
    return refuseCommand({
      headline: 'The app declares no languages, so it has no translations to check or lock.',
      guidance: 'Add a languages block with at least two languages, then run the command again.',
    })
  return languages
}

/** The target languages: those `--to` names, else every declared language but the default. */
const targetsOf = (languages: Languages, requested: readonly string[]): readonly string[] => {
  const declared = languages.supported.map((language) => language.code)
  const undeclared = requested.find((code) => !declared.includes(code))
  if (undeclared !== undefined)
    return refuseCommand({
      headline: `--to names "${undeclared}", which is not one of the app's languages (${declared.join(', ')}).`,
      guidance: 'Name a declared language, or leave --to out to use every other language.',
      exitCode: 2,
    })
  return (requested.length > 0 ? requested : declared).filter((code) => code !== languages.default)
}

/** The lock beside the config, or `undefined` when there is none yet. */
const readLock = async (lockPath: string): Promise<TranslationsLock | undefined> => {
  const file = Bun.file(lockPath)
  if (!(await file.exists())) return undefined
  const lock = parseTranslationsLock(await file.json().catch(() => undefined))
  if (lock === undefined)
    return refuseCommand({
      headline: `${lockPath} is not a translations lock this version reads.`,
      guidance: `Remove it and run 'sovrium translations lock' to write it again.`,
    })
  return lock
}

/** The refusal of a lock that cannot be written, in plain words. */
interface LockRefusal {
  readonly headline: string
  readonly guidance: string
}

/** The refusal of a directory standing at the lock's name. */
const directoryRefusal = (lockPath: string): LockRefusal => ({
  headline: `${lockPath} is a directory, so the lock cannot be written there.`,
  guidance: "Move or remove that directory, then run 'sovrium translations lock' again.",
})

/** The error codes of a directory the lock may not be written in: no permission, a read-only file system. */
const NOT_WRITABLE = new Set(['EACCES', 'EPERM', 'EROFS'])

/**
 * The refusal a failed write of the lock earns, from the error's code, or
 * `undefined` for any other failure (the crash path).
 */
export const lockWriteRefusal = (error: unknown, lockPath: string): LockRefusal | undefined => {
  const code = (error as { readonly code?: unknown } | null)?.code
  if (code === 'EISDIR' || code === 'ENOTEMPTY' || code === 'EEXIST')
    return directoryRefusal(lockPath)
  if (typeof code === 'string' && NOT_WRITABLE.has(code))
    return {
      headline: `The lock cannot be written in ${dirname(lockPath)}, which is not writable.`,
      guidance: "Make that directory writable, then run 'sovrium translations lock' again.",
    }
  return undefined
}

/** Refuse with the plain-words refusal of `error`, or rethrow it. */
const refuseLockWrite = (error: unknown, lockPath: string): never => {
  const refusal = lockWriteRefusal(error, lockPath)
  if (refusal === undefined) throw error
  return refuseCommand(refusal)
}

/** Refuse a directory standing at the lock's name, before anything is written. */
const refuseDirectoryAtLock = async (lockPath: string): Promise<void> => {
  const entry = await lstat(lockPath).catch(() => undefined)
  if (entry?.isDirectory() === true) refuseCommand(directoryRefusal(lockPath))
}

/**
 * Write the lock as a new file beside it, then rename it over the lock's name.
 * The new file is created exclusively under a name no one else holds, and a
 * rename replaces the entry itself: a link at the lock's name is replaced by
 * the lock, and its target is never opened for writing. A lock that cannot be
 * written is refused in plain words, the existing lock untouched and no new
 * file left behind.
 */
export const writeLock = async (lockPath: string, lock: TranslationsLock): Promise<void> => {
  const pending = join(dirname(lockPath), `.${TRANSLATIONS_LOCK_FILE}.${crypto.randomUUID()}.tmp`)
  await writeFile(pending, `${JSON.stringify(lock, null, 2)}\n`, { flag: 'wx' }).catch(
    async (error: unknown) => {
      await rm(pending, { force: true })
      refuseLockWrite(error, lockPath)
    }
  )
  await rename(pending, lockPath).catch(async (error: unknown) => {
    await rm(pending, { force: true })
    refuseLockWrite(error, lockPath)
  })
}

/** The lines a person reads for one target language: a count, then one line per finding. */
const languageLines = (
  source: string,
  language: string,
  findings: LanguageTranslationFindings
): readonly string[] => {
  const lines = [
    ...findings.missing.map((key) => `  missing   ${key}`),
    ...findings.stale.map((key) => `  stale     ${key}`),
    ...findings.glossary.map(
      (entry) => `  glossary  ${entry.key}: "${entry.term}" must be "${entry.expected}"`
    ),
    ...findings.excluded.map((entry) => `  excluded  ${entry.key}: "${entry.term}" changed`),
  ]
  const count = lines.length === 0 ? 'nothing to translate' : `${String(lines.length)} to review`
  return [`${source} → ${language}: ${count}`, ...lines]
}

/** The report a person reads. */
const reportLines = (report: TranslationsReport): readonly string[] =>
  Object.entries(report.languages).flatMap(([language, findings]) =>
    languageLines(report.source, language, findings)
  )

/** Handle `sovrium translations <check | lock>`. */
export const handleTranslationsCommand = withFlagsAsync(translationsFlags, async (args) => {
  const verb = args.subcommand
  if (verb !== 'check' && verb !== 'lock') return stopCommand(2, USAGE)
  const configPath = args.positionalArg ?? (await discoverValidationConfig())
  const languages = await validatedLanguages(configPath)
  const input: TranslationsInput = {
    source: languages.default,
    targets: targetsOf(languages, args.flags.to),
    dictionaries: languages.translations,
    settings: languages.translation,
  }
  const lockPath = join(dirname(resolve(configPath)), TRANSLATIONS_LOCK_FILE)
  if (verb === 'lock') await refuseDirectoryAtLock(lockPath)
  const lock = await readLock(lockPath)
  if (verb === 'lock') {
    const next = lockTranslations(input, lock)
    await writeLock(lockPath, next)
    const keys = input.targets.map(
      (language) => `${language}: ${String(Object.keys(next.languages[language] ?? {}).length)}`
    )
    return printLine(`Locked the translated keys (${keys.join(', ')}) in ${lockPath}`)
  }
  const report = checkTranslations(input, lock)
  printLine(args.flags.json ? JSON.stringify(report, null, 2) : reportLines(report).join('\n'))
  const count = findingCount(report)
  if (args.flags.strict && count > 0) {
    printStderr(`Error: ${String(count)} translation finding(s) under --strict.`)
    return stopCommand(1)
  }
  return undefined
})
