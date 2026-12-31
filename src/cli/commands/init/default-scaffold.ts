/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium init` with no template: a starter config named after the directory,
 * and under `--typescript` the files that make a typed config check. The
 * strategy is chosen in `init.ts`; the brief and its pointer are written by
 * the support files every road shares.
 *
 * The starter has sign-in, with email and password and nothing else: sign-up
 * stays closed, so nobody can make an account by themselves, and the first
 * administrator is the owner (the desktop app's first sign-up, the one-time
 * claim printed at the first start, or `sovrium admin create`). A page or a
 * rule for signed-in people therefore works from the first change.
 *
 * The sign-in and the languages are each in the file the layout gives them
 * (`app-file-layout.ts`), so an app grows the same way from its first part;
 * the root file names them. Under `--typescript` everything is in `app.ts`.
 *
 * `--language <code>` writes the starter's description in that language and
 * declares it as the app's language (English when none is given), so the engine's own home page of an app
 * with no page reads in it. The description is then the person's to change.
 */

import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { replaceProjectFiles } from '@/cli/commands/init/replaced-files'
import { writeConfigTypesFiles } from '@/cli/commands/types'
import { refuseCommand } from '@/cli/runtime/run-command'
import { singlePlaceOf } from '@/domain/models/app/app-file-layout'

/** The languages a blank app can be written in: its description, and how the language is named. */
export const BLANK_APP_LANGUAGES = {
  en: { description: 'A Sovrium application', locale: 'en-US', label: 'English' },
  fr: { description: 'Une application Sovrium', locale: 'fr-FR', label: 'Français' },
} as const

/** A language code `sovrium init --language` writes a blank app in. */
export type BlankAppLanguage = keyof typeof BLANK_APP_LANGUAGES

/** Whether `code` is a language a blank app can be written in. */
export const isBlankAppLanguage = (code: string): code is BlankAppLanguage =>
  Object.hasOwn(BLANK_APP_LANGUAGES, code)

/**
 * Sanitize a directory name into a valid npm package name for use in app.yaml.
 * Converts to lowercase, replaces invalid characters with hyphens,
 * strips leading dots/underscores/hyphens, and falls back to 'my-app'.
 */
const sanitizeAppName = (dirName: string): string => {
  const sanitized = dirName
    .toLowerCase()
    .replace(/[^a-z0-9-._~]/g, '-')
    .replace(/^[._-]+/, '')
    .replace(/-+/g, '-')
    .replace(/-$/, '')
  return sanitized.length > 0 ? sanitized : 'my-app'
}

/** The files of a blank app, by path in the project: the root, and the one each part it begins with has. */
const defaultYamlFiles = (
  appName: string,
  language: BlankAppLanguage,
  isTaken: (place: string) => boolean
): ReadonlyMap<string, string> => {
  const { description, locale, label } = BLANK_APP_LANGUAGES[language]
  const languages = singlePlaceOf('languages', isTaken)
  const auth = singlePlaceOf('auth', isTaken)
  return new Map([
    [
      languages,
      `default: ${language}\nsupported:\n  - { code: ${language}, locale: ${locale}, label: ${label} }\n`,
    ],
    [
      auth,
      [
        '# People sign in with their email and password. Nobody signs up by themselves:',
        '# the owner makes the accounts, their own first.',
        'strategies:',
        '  - type: emailAndPassword',
        '',
      ].join('\n'),
    ],
    [
      'app.yaml',
      [
        `name: ${sanitizeAppName(appName)}`,
        `description: ${description}`,
        'languages:',
        `  $ref: ./${languages}`,
        'auth:',
        `  $ref: ./${auth}`,
        '',
      ].join('\n'),
    ],
  ])
}

/**
 * Generate the default `app.ts` for `sovrium init --typescript`.
 *
 * The import is TYPE-ONLY and the object is checked with `satisfies` — never a
 * `defineConfig()` value import. The binary leaves bare-package specifiers
 * unresolved, so a value import would type-check and then fail at boot, whereas
 * `import type` is erased at transpile time and never resolved at all. That is
 * why the emitted declaration exports no runtime value either.
 *
 * `satisfies` over an `AppConfig` annotation: it validates the literal against
 * the type WITHOUT widening it, so the export keeps its precise shape and a
 * misspelled property is still an excess-property error.
 *
 * `sanitizeAppName` restricts the name to `[a-z0-9-._~]`, so no quote escaping
 * is required in the emitted single-quoted string.
 */
const generateDefaultAppTs = (appName: string, language?: BlankAppLanguage): string =>
  [
    "import type { AppConfig } from 'sovrium'",
    '',
    'export default {',
    `  name: '${sanitizeAppName(appName)}',`,
    `  description: '${BLANK_APP_LANGUAGES[language ?? 'en'].description}',`,
    ...(language === undefined
      ? []
      : [
          `  languages: { default: '${language}', supported: [{ code: '${language}', locale: '${BLANK_APP_LANGUAGES[language].locale}', label: '${BLANK_APP_LANGUAGES[language].label}' }] },`,
        ]),
    '  // People sign in with their email and password. Nobody signs up by themselves:',
    '  // the owner makes the accounts, their own first.',
    "  auth: { strategies: [{ type: 'emailAndPassword' }] },",
    '} satisfies AppConfig',
    '',
  ].join('\n')

/**
 * Write the blank app's files, each beside what already stands in the folder:
 * a file in the way keeps its place, unless `--force` replaces it.
 */
const writeYamlScaffold = async (
  targetDir: string,
  appName: string,
  { language = 'en', forceFlag }: DefaultScaffoldOptions
): Promise<readonly string[]> => {
  const files = defaultYamlFiles(
    appName,
    language,
    (place) => !forceFlag && existsSync(join(targetDir, place))
  )
  const stopped = await replaceProjectFiles(targetDir, files)
  if (stopped !== undefined) return refuseCommand(stopped)
  return [...files.keys()].toSorted().map((path) => join(targetDir, path))
}

/** How a blank app is written: `--typescript`, `--force`, and its language. */
export interface DefaultScaffoldOptions {
  readonly typescript: boolean
  readonly forceFlag: boolean
  readonly language?: BlankAppLanguage | undefined
}

/**
 * The no-template scaffold: `app.yaml` with a file for each part it begins
 * with — or, under `--typescript`, `app.ts` alone and the two files that make
 * the typed config check. Exactly ONE root is written:
 * `DEFAULT_CONFIG_FILENAMES` resolves `app.yaml` before `app.ts`, so both would
 * leave the typed config edited by its author and never read by the runtime.
 *
 * `sovrium.d.ts` + `tsconfig.json` are written here rather than left to a
 * follow-up `sovrium types` so the scaffolded directory type-checks and
 * validates on the first try. Emitting `app.ts` alone would hand the author a
 * config whose very first line — `import type { AppConfig } from 'sovrium'` —
 * is an unresolved-module error.
 */
export const scaffoldDefault = async (
  targetDir: string,
  appName: string | undefined,
  options: DefaultScaffoldOptions
): Promise<readonly string[]> => {
  const resolvedName = appName || basename(targetDir)
  if (!options.typescript) return writeYamlScaffold(targetDir, resolvedName, options)
  const createdPath = join(targetDir, 'app.ts')
  await writeFile(createdPath, generateDefaultAppTs(resolvedName, options.language))
  const typesFiles = await writeConfigTypesFiles(targetDir)
  return [
    createdPath,
    typesFiles.declarationPath,
    ...(typesFiles.tsconfigWritten ? [typesFiles.tsconfigPath] : []),
  ]
}
