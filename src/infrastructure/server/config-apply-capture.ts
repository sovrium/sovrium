/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The apply of a configuration, as the running server records it: at a start
 * once the listener is bound and the automations are registered, and after a
 * `--watch` reload has swapped the handler. Both go through
 * {@link captureConfigApply}, which reduces the configuration to checksums and
 * hands them to `triggerConfigAppliedAutomations`.
 *
 * The version is the configuration as written: the full sha256 (64 hex
 * characters) of its canonical JSON, every `$env` reference left unresolved
 * and nothing replaced by value. A variable's value is no part of it, so
 * rotating a secret is no new version, and a value that happens to equal a
 * page's title changes nothing; reformatting a file is no new version either.
 * Pages are digested the same way, one per path. Config files are digested by
 * their bytes, and only when an automation listens for the apply: reading a
 * TypeScript config's graph bundles it, which a start owes nobody otherwise.
 */

import { dirname, relative, sep } from 'node:path'
import { Data, Effect } from 'effect'
import { triggerConfigAppliedAutomations } from '@/application/use-cases/automations/trigger-config-applied'
import { canonicalJson } from '@/domain/kernel/format/canonical-json'
import { declaredApp } from '@/domain/models/app/pages/built-in-sign-in-page-service'
import { serverNow } from '@/domain/models/process-env/dev-clock'
import { collectConfigGraphFiles } from '@/infrastructure/config'
import { ConfigApplyRepositoryLive } from '@/infrastructure/database/repositories/automations/config-apply-repository-live'
import { logWarning } from '@/infrastructure/logging/logger'
import type { App } from '@/domain/models/app'
import type {
  ConfigApplySource,
  ConfigApplyState,
  DigestMap,
} from '@/domain/models/app/automations/trigger/config-applied-service'

/** The config files of an apply could not be read to digest them. */
class ConfigFilesUnreadable extends Data.TaggedError('ConfigFilesUnreadable')<{
  readonly cause: unknown
}> {}

/** The full sha256 of `text`, in hex. */
const sha256Hex = (text: string): string => {
  const hasher = new Bun.CryptoHasher('sha256')
  hasher.update(text)
  return hasher.digest('hex')
}

/** Whether an automation of `app` listens for a configuration being applied. */
const listensForApply = (app: App): boolean =>
  (app.automations ?? []).some((automation) =>
    automation.triggers.some((trigger) => trigger.type === 'config-applied')
  )

/** One digest per page path, over the page as written; pages sharing a path digest together. */
export const pageHashesOf = (pages: unknown): DigestMap => {
  if (!Array.isArray(pages)) return {}
  const byPath = pages.reduce<Readonly<Record<string, string>>>((acc, page: unknown) => {
    if (page === null || typeof page !== 'object') return acc
    const { path } = page as Readonly<Record<string, unknown>>
    if (typeof path !== 'string') return acc
    const text = canonicalJson(page)
    return { ...acc, [path]: acc[path] === undefined ? text : `${acc[path]}\n${text}` }
  }, {})
  return Object.fromEntries(Object.entries(byPath).map(([path, text]) => [path, sha256Hex(text)]))
}

/** One digest per file of the config's graph, keyed by its path from the config's directory. */
const fileHashesOf = (configPath: string): Effect.Effect<DigestMap | undefined> =>
  Effect.tryPromise({
    try: async () => {
      const base = dirname(configPath)
      const files = await collectConfigGraphFiles(configPath)
      const entries = await Promise.all(
        files.map(
          async (file) =>
            [
              relative(base, file).split(sep).join('/'),
              sha256Hex(await Bun.file(file).text()),
            ] as const
        )
      )
      return Object.fromEntries(entries)
    },
    catch: (cause) => new ConfigFilesUnreadable({ cause }),
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logWarning(`[config-applied] the config files could not be read: ${String(cause)}`)
      )
    ),
    // effect-swallow: the apply is still recorded and announced, naming no files.
    Effect.orElseSucceed(() => undefined)
  )

/**
 * The version and page digests of `app` as an apply records them: the
 * canonical JSON of the configuration as written. A `$env.NAME` reference (a
 * page's `access.password`, a table's `readPassword`) is part of the
 * configuration; the value the variable holds is not, and is never read here.
 */
export const configApplyDigestsOf = (
  app: App
): Pick<ConfigApplyState, 'version' | 'pageHashes'> => {
  const written = JSON.parse(JSON.stringify(declaredApp(app))) as Readonly<Record<string, unknown>>
  return {
    version: sha256Hex(canonicalJson(written)),
    pageHashes: pageHashesOf(written['pages']),
  }
}

/**
 * Record that the server now runs `app`, and start the `config-applied`
 * automations when it is a configuration the app had not applied before.
 * `configPath` is empty for a configuration passed whole, which has no files.
 */
export const captureConfigApply = Effect.fn('server.capture-config-apply')(function* (
  app: App,
  options: { readonly source: ConfigApplySource; readonly configPath: string }
) {
  const fileHashes =
    options.configPath !== '' && listensForApply(app)
      ? yield* fileHashesOf(options.configPath)
      : undefined
  yield* triggerConfigAppliedAutomations({
    app,
    current: { ...configApplyDigestsOf(app), fileHashes },
    source: options.source,
    appliedAt: new Date(serverNow(process.env).getTime()),
  }).pipe(Effect.provide(ConfigApplyRepositoryLive))
})
