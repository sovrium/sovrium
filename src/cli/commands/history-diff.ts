/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium history diff <from> [<to>]` — what changed between two kept versions.
 *
 * Both sides are versions the history kept, so both are configs that ran;
 * there is no diff against a file the operator names. Each side is read the
 * way `sovrium validate` reads a config (every `$ref` and module resolved,
 * `$env` references left as written), masked by the redactor the boot ledger
 * and the console use, and compared with the ledger's own algebra, so the CLI
 * and the console never disagree about what changed. A secret whose value
 * changed is reported by its path alone.
 */

import { Data, Effect } from 'effect'
import {
  diffSnapshotsWithSecretChanges,
  type MaskedSnapshot,
  type Snapshot,
} from '@/application/use-cases/admin/boot-ledger-diff'
import { redactAppConfigPaths } from '@/application/use-cases/admin/config/redact-app-config'
import { redactSecretsForApp } from '@/application/use-cases/automations/redact-secrets'
import { fromAsyncValue } from '@/cli/runtime/run-command'
import { printLine } from '@/infrastructure/logging/cli-output'
import { formatRecordedAt, jsonOut } from './config-history-versions'
import { historyRefusal, keptVersions, pickVersion, say } from './history'
import { versionListedFolders } from './history-shared-files'
import { isTypeScriptRoot, textDiffLines } from './history-text-diff'
import { readVersionConfig } from './history-version-config'
import { outsideRefs } from './history-version-refs'
import type { KeptVersion } from './config-history-store'
import type { CliStop } from '@/cli/runtime/run-command'

/** A version's graph did not load. */
class VersionUnreadable extends Data.TaggedError('VersionUnreadable')<{
  readonly reason: string
}> {}

/** The parameters of the redactor, as a raw config carries them. */
type RedactorInput = Parameters<typeof redactSecretsForApp>

/** A version diff refuses: one holding a link. */
const requirePlainFiles = (version: KeptVersion, ref: string): Effect.Effect<void, CliStop> =>
  version.links[0] === undefined
    ? Effect.void
    : Effect.fail(
        historyRefusal(
          `Version ${ref} holds a link (${version.links[0]}); diff reads plain files only.`
        )
      )

/** Read one version's config graph from its own directory, unresolved `$env` and all. */
const loadVersion = (version: KeptVersion, ref: string): Effect.Effect<Snapshot, CliStop> =>
  requirePlainFiles(version, ref).pipe(
    Effect.flatMap(() => requireInsideRefs(version, ref)),
    Effect.flatMap(() => readVersion(version, ref))
  )

/**
 * The comparison's lines: as text for a TypeScript config, which is never run
 * to be read; structurally and masked for a YAML or JSON one.
 */
const comparisonLines = (
  older: KeptVersion & { readonly ref: string },
  newer: KeptVersion & { readonly ref: string }
): Effect.Effect<readonly string[], CliStop> =>
  isTypeScriptRoot(older.root) || isTypeScriptRoot(newer.root)
    ? Effect.gen(function* () {
        yield* requirePlainFiles(older, older.ref)
        yield* requirePlainFiles(newer, newer.ref)
        return yield* fromAsyncValue(() => textDiffLines(older, newer))
      })
    : Effect.gen(function* () {
        const before = maskOf(yield* loadVersion(older, older.ref))
        const after = maskOf(yield* loadVersion(newer, newer.ref))
        return diffSnapshotsWithSecretChanges(before, after)
      })

/** A version diff refuses: one whose `$ref` leaves it. */
const requireInsideRefs = (version: KeptVersion, ref: string): Effect.Effect<void, CliStop> =>
  Effect.flatMap(
    fromAsyncValue(async () =>
      outsideRefs(
        version.directory,
        version.files,
        await versionListedFolders(version.directory, version.root)
      )
    ),
    (outside) =>
      outside[0] === undefined
        ? Effect.void
        : Effect.fail(
            historyRefusal(
              `Version ${ref} refers to a file outside the version (${outside[0]}); diff reads the version only.`
            )
          )
  )

/** Read the graph of a YAML or JSON version that holds plain files only. Nothing is run. */
const readVersion = (version: KeptVersion, ref: string): Effect.Effect<Snapshot, CliStop> =>
  Effect.tryPromise({
    try: async () => (await readVersionConfig(version)) as Snapshot,
    catch: (cause) =>
      new VersionUnreadable({ reason: cause instanceof Error ? cause.message : String(cause) }),
  }).pipe(
    Effect.catchTag('VersionUnreadable', (failure) =>
      Effect.fail(historyRefusal(`Version ${ref} could not be read: ${failure.reason}`))
    )
  )

/** Mask a stored config the way the boot ledger and the console mask it. */
const maskOf = (stored: Snapshot): MaskedSnapshot => {
  const byPath = redactAppConfigPaths(stored)
  const redacted = redactSecretsForApp(
    byPath,
    stored['env'] as RedactorInput[1],
    process.env,
    stored['connections'] as RedactorInput[3]
  ) as Snapshot
  return { redacted, stored }
}

/** One side's header line: its name and when it was recorded. */
const sideLine = (mark: '---' | '+++', version: KeptVersion): string =>
  `${mark} ${version.name} (${formatRecordedAt(version.recordedAt)})`

/** A kept version with its number in the list. */
type NumberedVersion = KeptVersion & { readonly number: number }

/** One side as `--json` names it. */
const sideOf = (version: NumberedVersion) => ({
  number: version.number,
  name: version.name,
  recordedAt: version.recordedAt ?? null,
})

/** Print the comparison, as text or as one JSON document. */
const printDiff = (
  older: NumberedVersion,
  newer: NumberedVersion,
  lines: readonly string[],
  json: boolean
): void => {
  if (json) {
    printLine(
      jsonOut({
        format: 'sovrium-config-history-diff',
        schemaVersion: 1,
        from: sideOf(older),
        to: sideOf(newer),
        lines,
      })
    )
    return
  }
  say(sideLine('---', older))
  say(sideLine('+++', newer))
  lines.forEach((line) => say(line))
}

/**
 * Compare two kept versions, the older on the `-` side whichever order they
 * were named in; `<to>` defaults to the newest.
 *
 * @public
 */
export const historyDiff = (
  fromRef: string,
  toArg: string | undefined,
  json: boolean
): Effect.Effect<void, CliStop> =>
  Effect.gen(function* () {
    const toRef = toArg ?? '1'
    const versions = yield* keptVersions
    const from = { ...(yield* pickVersion(fromRef, versions)), ref: fromRef }
    const to = { ...(yield* pickVersion(toRef, versions)), ref: toRef }
    // A larger number is an older version.
    const [older, newer] = from.number >= to.number ? [from, to] : [to, from]
    const lines = yield* comparisonLines(older, newer)
    if (lines.length === 0 && !json) {
      return say(`No difference between ${fromRef} and ${toRef}.`)
    }
    printDiff(older, newer, lines, json)
  })
