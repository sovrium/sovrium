/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  REDACTED_REPORT_VALUE,
  redactValues,
  textOf,
  type SecretValue,
  type SecretWord,
} from '@/domain/kernel/sanitize/issue-report-redaction'
import {
  buildIssueReportUrl,
  computeErrorSignature,
  formatIssueTitle,
  type IssueFormFieldValue,
  type IssueFormFields,
} from '@/domain/kernel/url/issue-report-url'
import { packageManagerOfExecPath } from '@/domain/kernel/url/package-manager-install'

/**
 * What a bug report says about the installation, and what a failure report
 * says about the failure — the half of reporting that is the same wherever the
 * report is offered (the `report` verb, a failed start or build, a crash, a
 * server error found by its request id, a run that stopped on an internal
 * error). The URL itself is {@link buildIssueReportUrl}'s.
 *
 * Pure: the caller reads the process (environment, version, platform) and
 * passes the values in.
 */

/** An install channel, worded as the bug form's dropdown words it. */
export type InstallChannel = IssueFormFieldValue<'install-channel'>

/** A database, worded as the bug form's dropdown words it. */
export type DatabaseKind = IssueFormFieldValue<'database'>

/** The four facts every bug report carries. */
export interface IssueReportFacts {
  readonly version: string
  /** The platform and the processor architecture, `linux x64`. */
  readonly os: string
  readonly installChannel: InstallChannel
  readonly database: DatabaseKind
}

/** The install markers an install sets for itself, by the form's wording. */
const MARKED_CHANNELS: Readonly<Record<string, InstallChannel>> = {
  binary: 'Binary',
  desktop: 'Desktop app',
  docker: 'Docker',
  homebrew: 'Homebrew',
  scoop: 'Scoop',
}

/** What the install channel is read from. */
export interface InstallChannelProbe {
  /** `SOVRIUM_INSTALL_METHOD`, the marker the image, the desktop app and the tests set. */
  readonly marker: string | undefined
  /** This binary's own path. */
  readonly execPath: string
  /** Whether this is a compiled binary rather than the source tree run by Bun. */
  readonly compiled: boolean
}

/**
 * How this Sovrium was installed: its marker when it set one, else a package
 * manager recognised from the binary's own path
 * ({@link packageManagerOfExecPath}), else a binary — or, when the
 * process runs from the source tree, `Built from source`.
 */
export const installChannelOf = (probe: InstallChannelProbe): InstallChannel => {
  const marked = MARKED_CHANNELS[probe.marker?.trim().toLowerCase() ?? '']
  if (marked !== undefined) return marked
  if (!probe.compiled) return 'Built from source'
  const manager = packageManagerOfExecPath(probe.execPath)
  if (manager === 'homebrew') return 'Homebrew'
  if (manager === 'scoop') return 'Scoop'
  return 'Binary'
}

/**
 * The database a `DATABASE_URL` names, read off its scheme alone: nothing is
 * dialled and nothing of the address is kept.
 */
export const databaseKindOf = (databaseUrl: string | undefined): DatabaseKind =>
  /^postgres(?:ql)?:\/\//i.test(databaseUrl?.trim() ?? '') ? 'PostgreSQL' : 'SQLite'

/** The bug form's fields for `facts`, plus whatever the report adds. */
export const bugReportFields = (
  facts: IssueReportFacts,
  extra: IssueFormFields<'bug.yml'> = {}
): IssueFormFields<'bug.yml'> => ({
  version: facts.version,
  os: facts.os,
  'install-channel': facts.installChannel,
  database: facts.database,
  ...extra,
})

// --- Scrubbing ---------------------------------------------------------------

/**
 * Whether an environment variable's name marks its value as secret: a name
 * holding `SECRET`, `PASSWORD` or `TOKEN`, ending in `_KEY`, `DATABASE_URL`,
 * or `DATABASE_READ_REPLICA_URLS` (its addresses carry passwords).
 */
export const isSecretEnvName = (name: string): boolean =>
  /SECRET|PASSWORD|TOKEN/i.test(name) ||
  /_KEY$/i.test(name) ||
  /^DATABASE_(?:URL|READ_REPLICA_URLS)$/i.test(name)

/** A value shorter than this is not searched for: it would match ordinary words. */
const MIN_SECRET_LENGTH = 6

/** A database password shorter than this is not searched for on its own, only within its address. */
const MIN_PASSWORD_ALONE_LENGTH = 8

/** Whether `text` is an address with a password in it (`scheme://user:password@host`). */
const isUrlWithPassword = (text: string): boolean =>
  /^[a-z][a-z0-9+.-]*:\/\//i.test(text) && URL.canParse(text) && new URL(text).password !== ''

/** The comma-separated parts of a value, each trimmed: one address of a list is named alone. */
const partsOf = (value: string): readonly string[] =>
  value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')

/** `text` percent-decoded, or as written when it does not decode. */
const decodedOrSelf = (text: string): string => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** The password of an address, as written in it and decoded, each to be removed where it stands alone. */
const passwordsOf = (address: string): readonly SecretWord[] => {
  const written = new URL(address).password
  return [written, decodedOrSelf(written)].map((word) => ({ word }))
}

/**
 * The secrets a variable's value holds: the whole value of a secret-named
 * variable, and of any variable whose value holds an address with a password,
 * and each address of a comma-separated list on its own, and the
 * percent-encoded form of each of them, as a connection string passed in a
 * query parameter prints it; and, for every address with a password, that
 * password alone, as written and decoded, from 8 characters and only where it
 * stands as a word of its own.
 */
const secretsOf = (name: string, value: string): readonly SecretValue[] => {
  const parts = partsOf(value)
  const withPassword = parts.filter(isUrlWithPassword)
  if (!isSecretEnvName(name) && withPassword.length === 0) return []
  const whole = [value, ...(parts.length > 1 ? parts : [])]
  const alone = withPassword
    .flatMap(passwordsOf)
    .filter((secret) => secret.word.length >= MIN_PASSWORD_ALONE_LENGTH)
  return [...whole, ...whole.map(encodeURIComponent), ...alone]
}

/**
 * The values of the secret variables in `env`, longest first, so a value
 * containing another is replaced whole.
 */
export const secretEnvValues = (
  env: Readonly<Record<string, string | undefined>>
): readonly SecretValue[] =>
  Array.from(
    new Map(
      Object.entries(env)
        .flatMap(([name, value]) => secretsOf(name, value ?? ''))
        .filter((secret) => textOf(secret).length >= MIN_SECRET_LENGTH)
        .map((secret) => [typeof secret === 'string' ? `v:${secret}` : `w:${secret.word}`, secret])
    ).values()
  ).toSorted((a, b) => textOf(b).length - textOf(a).length)

/** What a report's text is cleaned of before it leaves the machine. */
export interface ReportScrub {
  /** Values never to print (secret variables' values): wherever they appear, or alone for a {@link SecretWord}. */
  readonly secretValues: readonly SecretValue[]
  /** The project's directory, in every spelling it may appear in (a symlink's target too). */
  readonly projectDirs: readonly string[]
  /** The home directory. */
  readonly home: string | undefined
}

/**
 * A stack frame's location under Sovrium's own `src/` tree, rewritten as the
 * repository-relative path (`src/index.ts:12:3`), so a frame names the code and
 * not the directory it was installed or checked out into.
 */
const normalizeSourcePaths = (text: string): string =>
  text.replace(/(?:file:\/\/)?[^\s()'"]*[\\/]src[\\/][^\s()'"]*/g, (token) => {
    const path = token.replace(/\\/g, '/')
    return `src/${path.slice(path.lastIndexOf('/src/') + '/src/'.length)}`
  })

/**
 * `text` with the project directory read as `.` and the home directory as `~`,
 * every frame of Sovrium's own code made repository-relative, and every
 * secret value redacted.
 */
export const scrubReportText = (text: string, scrub: ReportScrub): string => {
  const redacted = redactValues(text, scrub.secretValues)
  const dirs = [...scrub.projectDirs]
    .filter((dir) => dir.length > 1)
    .toSorted((a, b) => b.length - a.length)
  const relative = dirs.reduce((current, dir) => current.split(dir).join('.'), redacted)
  const home = scrub.home !== undefined && scrub.home.length > 1 ? scrub.home : undefined
  const homeless = home === undefined ? relative : relative.split(home).join('~')
  return normalizeSourcePaths(homeless)
}

// --- What a failure report chooses --------------------------------------------

/** The kind of bug every report built from a failure is filed under. */
export const CRASH_BUG_KIND = 'crash-or-data-loss'

/**
 * The bug form's Domain for the surface a failure is titled with. A surface
 * with no domain of its own (`start`, `build`, `validate`, any other command)
 * reports under `cli`.
 */
const SURFACE_DOMAINS: Readonly<Record<string, string>> = {
  automation: 'automations',
  migrate: 'migrations',
  table: 'tables',
  record: 'tables',
  page: 'pages',
  request: 'api',
}

/** The Domain a failure of `surface` is reported under. */
export const reportDomainOf = (surface: string): string =>
  Object.hasOwn(SURFACE_DOMAINS, surface) ? (SURFACE_DOMAINS[surface] ?? 'cli') : 'cli'

/** How to check the fix of a server answer that met an internal error. */
export const requestVerification = (signature: string): string =>
  `Repeat the request; the server no longer answers an internal error with \`[sig:${signature}]\`.`

/** How to check the fix of a run that stopped on an internal error. */
export const automationVerification = (signature: string): string =>
  `Run the automation again; the run no longer stops with \`[sig:${signature}]\`.`

/** How to check the fix of a failed command. */
const commandVerification = (command: string, signature: string): string =>
  `Re-run \`sovrium ${command}\`; the \`[sig:${signature}]\` failure no longer appears.`

/**
 * The bug form's two required choices a failure already knows — its Domain,
 * from where it failed, and its Kind of bug — plus how to verify the fix.
 */
export const failureChoices = (
  surface: string,
  verification: string
): IssueFormFields<'bug.yml'> => ({
  domain: reportDomainOf(surface),
  'bug-kind': CRASH_BUG_KIND,
  verification,
})

/** Every issue, open or closed, that names a failure signature. */
const ISSUES_URL = 'https://github.com/sovrium/sovrium/issues'

/**
 * The address that searches every issue, open AND closed, for `signature`: an
 * open match is where to add what you know, a closed one means the bug is back.
 */
export const signatureSearchUrl = (signature: string): string =>
  `${ISSUES_URL}?q=${encodeURIComponent(`is:issue "sig:${signature}"`)}`

/** A failure report's title, read back: where it failed and its signature. */
export const parseFailureTitle = (
  title: string
): { readonly surface: string; readonly signature: string } | undefined => {
  const match = /^([^:\s]+): .* \[sig:([0-9a-f]{8})\]$/.exec(title)
  return match === null ? undefined : { surface: match[1] ?? '', signature: match[2] ?? '' }
}

// --- Failure reports ----------------------------------------------------------

/** A failure, as a report needs it. An `Error` passes as-is. */
export interface ReportedFailure {
  readonly name: string
  readonly stack?: string | undefined
}

/** The prefilled bug report a failure offers: its title and its address. */
export interface FailureReport {
  readonly title: string
  readonly signature: string
  readonly url: string
}

/**
 * The bug report for a failure of `command`: titled with the command, the
 * error class and its signature, `logs` holding `text` (scrubbed by the
 * caller), the installation facts filled in, and the Domain, the Kind of bug
 * and the verification it already knows ({@link failureChoices}).
 */
export const buildFailureReport = (input: {
  readonly command: string
  readonly failure: ReportedFailure
  readonly logs: string
  readonly facts: IssueReportFacts
}): FailureReport => {
  const signature = computeErrorSignature(input.failure)
  const title = formatIssueTitle(input.command, input.failure.name, signature)
  return {
    title,
    signature,
    url: buildIssueReportUrl({
      form: 'bug.yml',
      title,
      fields: bugReportFields(input.facts, {
        logs: input.logs,
        ...failureChoices(input.command, commandVerification(input.command, signature)),
      }),
    }),
  }
}

/**
 * What an error class name looks like. A failure's `name` is free to be any
 * text — a plain object failed with can carry a `name` that is a person's or a
 * record's — and the name titles a PUBLIC report and a log line, so only a
 * class-shaped one is used.
 */
const CLASS_NAME = /^[A-Za-z_$][\w$.]{0,79}$/

const asClassName = (value: unknown): string | undefined =>
  typeof value === 'string' && CLASS_NAME.test(value) ? value : undefined

/** The name a caught value reports under: its own class name, else `Error`. */
export const failureName = (error: unknown): string => {
  if (error instanceof Error) return asClassName(error.name) ?? 'Error'
  if (error !== null && typeof error === 'object') {
    const { _tag, name } = error as { readonly _tag?: unknown; readonly name?: unknown }
    return asClassName(name) ?? asClassName(_tag) ?? 'Error'
  }
  return 'Error'
}

/** The stack a caught value carries, if any. */
export const failureStack = (error: unknown): string | undefined => {
  if (error === null || typeof error !== 'object') return undefined
  const { stack } = error as { readonly stack?: unknown }
  return typeof stack === 'string' ? stack : undefined
}

// --- An attached configuration -------------------------------------------------

/**
 * The defaults of a config's `env` entries that are secret — every one whose
 * entry does not say `secret: false`, the rule the console follows when it
 * shows the configuration as booted.
 */
export const secretEnvDefaultsOf = (config: unknown): readonly string[] => {
  if (config === null || typeof config !== 'object') return []
  const { env } = config as { readonly env?: unknown }
  if (!Array.isArray(env)) return []
  return env.flatMap((entry: unknown) => {
    if (entry === null || typeof entry !== 'object') return []
    const { default: value, secret } = entry as {
      readonly default?: unknown
      readonly secret?: unknown
    }
    if (secret === false) return []
    return typeof value === 'string' || typeof value === 'number' ? [String(value)] : []
  })
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * `text` (a configuration file as written) with each of `defaults` redacted
 * where it is the value of a `default` key — and only there, so a default that
 * happens to equal an ordinary word elsewhere in the file is left alone.
 */
export const redactEnvDefaults = (text: string, defaults: readonly string[]): string =>
  defaults.reduce(
    (current, value) =>
      value === ''
        ? current
        : current.replace(
            new RegExp(
              `(\\bdefault["']?\\s*[:=]\\s*["']?)${escapeRegExp(value)}(?=["']?(?:[\\s,}\\]]|$))`,
              'g'
            ),
            (_match, head: string) => `${head}${REDACTED_REPORT_VALUE}`
          ),
    text
  )
