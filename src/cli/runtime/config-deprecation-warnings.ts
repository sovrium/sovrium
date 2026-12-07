/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { parseJsonText } from '@/domain/kernel/format/json-text'
import { escapeRegExp } from '@/domain/kernel/sanitize/escape-regexp'
import {
  DEPRECATED_KEYS,
  collectDeprecationWarnings,
  type DeprecatedKey,
} from '@/domain/models/app/app-deprecated-keys'
import { collectAttachmentTokenWarnings } from '@/domain/models/app/attachment-token-validation'
import { collectTemplateCycleWarnings } from '@/domain/models/app/automations/template-cycle-validation'
import { collectRedirectHostWarnings } from '@/domain/models/app/forms/form-redirect-host-validation'
import { collectStandaloneColumnWarnings } from '@/domain/models/app/forms/form-standalone-column-validation'
import { collectLinkDestinationOriginWarnings } from '@/domain/models/app/links/link-destination-origin-validation'
import { collectViewParamWarnings } from '@/domain/models/app/pages/data-source-view-validation'
import { collectMarkupPlacementWarnings } from '@/domain/models/app/pages/markup-placement-warnings-validation'
import { collectNavigationDepthWarnings } from '@/domain/models/app/pages/navigation-menu-depth-validation'
import { collectSharedChannelWarnings } from '@/domain/models/app/pages/shared-channel-warnings-validation'
import { collectTemplateWarnings } from '@/domain/models/app/pages/template-warnings-validation'
import { collectWriteOnlyControlWarnings } from '@/domain/models/app/pages/write-only-control-condition-validation'
import { collectEngineNameWarnings } from '@/domain/models/app/tables/engine-relation-name-validation'
import { collectDateDefaultWarnings } from '@/domain/models/app/tables/fields/field-types/date-time/date-default-validation'
import {
  collectCurrentUserLookalikeWarnings,
  collectCurrentUserReferenceDeprecations,
  collectCurrentUserReferenceProblems,
} from '@/domain/models/app/tables/row-rule-reference-validation'
import { collectUniqueIndexNameWarnings } from '@/domain/models/app/tables/unique-index-name-validation'
import { collectViewRelativeDateWarnings } from '@/domain/models/app/tables/views/view-relative-date-validation'
import { printStderr } from '@/infrastructure/logging/cli-output'

/**
 * The environment variable that ADDS entries to the deprecation table.
 *
 * The production table is empty until a key is deprecated under [internal ref]; this
 * lets a spec exercise the warning path with a key the production table does
 * not name, without waiting for one to be deprecated. The value is a JSON array
 * of `{ node, discriminant?, key, replacement, deprecatedIn, removedIn }`. `node` is the dotted path with its indices left
 * empty — `tables[].fields[]` — never a regular expression, so a value from the
 * environment cannot carry a backtracking pattern. It can only ever add
 * warnings: it never changes what decodes or the exit code.
 */
const EXTRA_DEPRECATIONS_ENV = 'SOVRIUM_DEPRECATED_KEYS_FIXTURE'

const isString = (value: unknown): value is string => typeof value === 'string'

/** `tables[].fields[]` → `/^tables\[\d+\]\.fields\[\d+\]$/`: escaped, then `[]` widened to any index. */
const nodePattern = (path: string): RegExp =>
  new RegExp(`^${escapeRegExp(path).replaceAll('\\[\\]', '\\[\\d+\\]')}$`)

/** One raw entry, or `undefined` when it is malformed (a bad entry is skipped, never fatal). */
const toDeprecatedKey = (raw: unknown): DeprecatedKey | undefined => {
  if (typeof raw !== 'object' || raw === null) return undefined
  const entry = raw as Readonly<Record<string, unknown>>
  const { node, key, replacement, deprecatedIn, removedIn, discriminant } = entry
  if (![node, key, replacement, deprecatedIn, removedIn].every(isString)) return undefined
  return {
    node: nodePattern(node as string),
    key: key as string,
    replacement: replacement as string,
    deprecatedIn: deprecatedIn as string,
    removedIn: removedIn as string,
    ...(isString(discriminant) && { discriminant }),
  }
}

/** The entries the environment adds; `[]` when unset or unparseable. */
const extraDeprecations = (): readonly DeprecatedKey[] => {
  const value = process.env[EXTRA_DEPRECATIONS_ENV]
  if (value === undefined || value.trim() === '') return []
  const parsed = parseJsonText(value)
  return Array.isArray(parsed)
    ? parsed.map(toDeprecatedKey).filter((entry) => entry !== undefined)
    : []
}

/**
 * Every warning the RAW config earns, in the order `sovrium validate` prints them.
 *
 * Pure, so the stdio config tools return the very list the CLI prints: a
 * deprecated key still decodes, so nothing downstream would ever mention it,
 * and two copies of this list would be free to disagree.
 */
export const collectConfigDeprecationWarnings = (
  config: unknown
): readonly { readonly message: string }[] => [
  ...collectDeprecationWarnings(config, [...DEPRECATED_KEYS, ...extraDeprecations()]),
  // A bare attachment token inside a files address: still accepted, now an address.
  ...collectAttachmentTokenWarnings(config),
  // A shared-filter channel with one side only, and the id-based search box.
  ...collectSharedChannelWarnings(config),
  // A template named like the console's own, and guidance a transparent one never draws.
  ...collectTemplateWarnings(config),
  // A navigation menu nesting a third level, which it never draws.
  ...collectNavigationDepthWarnings(config),
  // A control condition on a write-only field's own value, deprecated.
  ...collectWriteOnlyControlWarnings(config),
  // A table stored under a name the engine holds that some config can still use: refused from 0.50.0.
  ...collectEngineNameWarnings(config),
  // A unique rule under an index name another rule or the engine holds: refused from 0.50.0.
  ...collectUniqueIndexNameWarnings(config),
  // A date or datetime default that names no date: kept as written.
  ...collectDateDefaultWarnings(config),
  // A form redirect quoting an answer in its host name: sent home, refused in a later release.
  ...collectRedirectHostWarnings(config),
  // A value that reads like the signed-in person but is compared as text.
  ...collectCurrentUserLookalikeWarnings(config),
  // A misspelled $currentUser in a selection or collection filter: refused in a later release.
  ...collectCurrentUserReferenceDeprecations(config),
  // A view filter value read as a relative date that is not one: matches no record, refused in a later release.
  ...collectViewRelativeDateWarnings(config),
  // A link destination written as a path that a browser sends elsewhere: refused in a later release.
  ...collectLinkDestinationOriginWarnings(config),
  // A standalone question named like a column the mapping does not name: its answer is not written there.
  ...collectStandaloneColumnWarnings(config),
  // A filled value where an author's HTML reads it as code or a name: written empty.
  ...collectMarkupPlacementWarnings(config),
  // Action templates reaching each other through $ref: the repeated step fails, refused in a later release.
  ...collectTemplateCycleWarnings(config),
  // A component addressing its record by a field its view leaves out: finds none, refused from 0.50.0.
  ...collectViewParamWarnings(config),
]

/**
 * Print one `Warning:` line per warning {@link collectConfigDeprecationWarnings}
 * finds, on stderr.
 *
 * Called by `validate`, `start` and `build` on the parsed config BEFORE it is
 * decoded. Stderr, so a caller piping stdout still reads only the verdict; the
 * exit code is untouched, because a deprecated key is still accepted.
 */
export const printConfigDeprecationWarnings = (config: unknown): void => {
  const warnings = collectConfigDeprecationWarnings(config)
  if (warnings.length === 0) return
  printStderr(warnings.map((warning) => `Warning: ${warning.message}`).join('\n'))
}

/**
 * Print one `Warning:` line per value naming `$currentUser` in a spelling the
 * engine does not resolve, on stderr. `sovrium validate` REFUSES the same
 * values, from the same collector; `start`, `build` and a watch reload keep
 * serving an instance upgraded in place, where each such value admits no row.
 *
 * `withDeprecations` adds the positions that are only warned about in this
 * release: a watch reload asks for them, because it prints nothing else, while
 * `start` and `build` already print them with the deprecations.
 */
export const printConfigReferenceWarnings = (
  config: unknown,
  options: { readonly withDeprecations?: boolean } = {}
): void => {
  const problems = [
    ...collectCurrentUserReferenceProblems(config),
    ...(options.withDeprecations === true ? collectCurrentUserReferenceDeprecations(config) : []),
  ]
  if (problems.length === 0) return
  printStderr(problems.map((problem) => `Warning: ${problem.message}`).join('\n'))
}

/**
 * {@link printConfigDeprecationWarnings} and {@link printConfigReferenceWarnings}
 * on a loaded schema, handing it back: `start` and `build` warn on the raw `app`
 * before it reaches the decoder.
 */
export const warnDeprecatedKeys = <T extends { readonly app: unknown }>(resolved: T): T => {
  printConfigDeprecationWarnings(resolved.app)
  printConfigReferenceWarnings(resolved.app)
  return resolved
}

/**
 * The `notices` the stdio config tools return: the decoder's own notices, then
 * every warning {@link collectConfigDeprecationWarnings} finds on the raw
 * config, then `validateWarnings` (what `sovrium validate` prints after the
 * decode), each message once. `[]` when there is nothing to say.
 */
export const configToolNotices = (
  decoderNotices: readonly string[],
  config: unknown,
  validateWarnings: readonly string[] = []
): readonly string[] => [
  ...new Set([
    ...decoderNotices,
    ...collectConfigDeprecationWarnings(config).map((warning) => warning.message),
    ...validateWarnings,
  ]),
]
