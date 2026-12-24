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
 * `--language <code>` writes the starter's description in that language and
 * declares it as the app's language, so the engine's own home page of an app
 * with no page reads in it. The description is then the person's to change.
 */

import { writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { writeConfigTypesFiles } from '@/cli/commands/types'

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

/**
 * Generate default app.yaml content using the directory name as the app name
 */
const generateDefaultAppYaml = (appName: string, language?: BlankAppLanguage): string =>
  [
    `name: ${sanitizeAppName(appName)}`,
    `description: ${BLANK_APP_LANGUAGES[language ?? 'en'].description}`,
    ...(language === undefined
      ? []
      : [
          'languages:',
          `  default: ${language}`,
          '  supported:',
          `    - { code: ${language}, locale: ${BLANK_APP_LANGUAGES[language].locale}, label: ${BLANK_APP_LANGUAGES[language].label} }`,
        ]),
    '# People sign in with their email and password. Nobody signs up by themselves:',
    '# the owner makes the accounts, their own first.',
    'auth:',
    '  strategies:',
    '    - type: emailAndPassword',
    '',
  ].join('\n')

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
 * Write the config file to the target directory.
 *
 * `configFilename` is `app.yaml` by default and `app.ts` under `--typescript`.
 * Exactly ONE of them is written: `DEFAULT_CONFIG_FILENAMES` resolves
 * `app.yaml` before `app.ts`, so scaffolding both would leave the typed config
 * permanently shadowed — edited by its author and never read by the runtime.
 */
const writeScaffoldFiles = async (
  targetDir: string,
  configFilename: string,
  configContent: string
): Promise<string> => {
  const targetPath = join(targetDir, configFilename)
  await writeFile(targetPath, configContent)
  return targetPath
}

/**
 * The no-template scaffold: a config file — and,
 * under `--typescript`, the two files that make the typed config check.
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
  typescript: boolean,
  language?: BlankAppLanguage
): Promise<readonly string[]> => {
  const resolvedName = appName || basename(targetDir)
  const createdPath = typescript
    ? await writeScaffoldFiles(targetDir, 'app.ts', generateDefaultAppTs(resolvedName, language))
    : await writeScaffoldFiles(
        targetDir,
        'app.yaml',
        generateDefaultAppYaml(resolvedName, language)
      )

  const typesFiles = typescript ? await writeConfigTypesFiles(targetDir) : undefined
  const typesPaths = typesFiles
    ? [typesFiles.declarationPath, ...(typesFiles.tsconfigWritten ? [typesFiles.tsconfigPath] : [])]
    : []

  return [createdPath, ...typesPaths]
}
