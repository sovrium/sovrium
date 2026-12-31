/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `bun run library:fetch-sources [provider…]` — the vendor specifications the
 * operation sets are generated from, which this repository does not hold.
 *
 * Every provider whose `scripts/library/sources/<provider>/manifest.json` says
 * `"retrieval": "fetched-at-build"` is brought from the URL it pins into the
 * gitignored `.cache/library-sources/`, or left alone when it is already there.
 * A download whose sha256 is not the pinned one is refused and never kept.
 *
 * A provider whose manifest says `"retrieval": "no-pinned-address"` is never
 * downloaded: its URL serves whatever is current, not the pinned bytes. A run over
 * every provider names it and goes on; asked for by name, it exits 1 unless a copy
 * with the pinned sha256 is already in the cache. Bytes with another sha256 there
 * exit 1 either way.
 *
 * Optional: `Library Operations` holds every committed set to its pins without
 * it. With it, the same check regenerates each set and compares it byte for
 * byte, which is what to run after editing `scripts/lib/library-openapi*.ts`.
 * Nothing fetched is run, and nothing in the tree is written.
 */

import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import { printDocument, printFailure } from '@/infrastructure/logging/cli-output'
import {
  cachedState,
  ensureFetchedSources,
  mismatchFailure,
  noAddressFailure,
  pinnedProviders,
  readManifest,
  retrievalOf,
  withoutAddress,
} from '../lib/library-sources'

class SourceFetchError extends Data.TaggedError('SourceFetchError')<{
  readonly provider: string
  readonly reason: string
}> {}

const bring = (provider: string) =>
  Effect.tryPromise({
    try: async () => (await ensureFetchedSources(provider)).map((miss) => ({ provider, ...miss })),
    catch: (cause) =>
      new SourceFetchError({
        provider,
        reason: cause instanceof Error ? cause.message : String(cause),
      }),
  }).pipe(
    Effect.map((mismatches) => ({ provider, mismatches, unreachable: undefined })),
    Effect.catchTag('SourceFetchError', ({ reason }) =>
      Effect.succeed({ provider, mismatches: [], unreachable: reason })
    )
  )

const program = Effect.gen(function* () {
  const requested = process.argv.slice(2).filter((arg) => !arg.startsWith('-'))
  const fetched = pinnedProviders().filter(
    (provider) => retrievalOf(readManifest(provider)) === 'fetched-at-build'
  )
  const unaddressed = withoutAddress(pinnedProviders())
  const unknown = requested.filter(
    (provider) => !fetched.includes(provider) && !unaddressed.includes(provider)
  )
  if (unknown.length > 0) {
    printFailure({
      headline: `No specification to fetch for ${unknown.join(', ')}; nothing was fetched.`,
      guidance: `Fetched rather than committed: ${fetched.join(', ')}.`,
    })
    return 1
  }
  const asked = requested.length > 0 ? requested : [...fetched, ...unaddressed]
  const local = asked
    .filter((provider) => unaddressed.includes(provider))
    .map((provider) => ({ provider, state: cachedState(provider) }))
  const inState = (state: 'absent' | 'pinned' | 'other') =>
    local.filter((entry) => entry.state === state).map(({ provider }) => provider)
  const results = yield* Effect.forEach(
    asked.filter((provider) => fetched.includes(provider)),
    bring,
    { concurrency: 'unbounded' }
  )
  const ready = results.filter((r) => r.mismatches.length === 0 && r.unreachable === undefined)
  const absent = inState('absent')
  const lines = [
    ...[...ready.map(({ provider }) => provider), ...inState('pinned')].map((provider) => ({
      glyph: 'ok' as const,
      text: `${provider}: cached, and the pinned bytes`,
    })),
    ...(requested.length > 0 ? [] : absent).map((provider) => ({
      glyph: 'warn' as const,
      text: `${provider}: not fetched, no public address serves the pinned bytes`,
    })),
  ]
  if (lines.length > 0) printDocument([lines])
  const refused = requested.length > 0 ? absent : []
  if (refused.length > 0) printFailure(noAddressFailure(refused, 'nothing was fetched for it'))
  const others = inState('other')
  if (others.length > 0)
    printFailure({
      headline: `The cached copy of ${others.join(', ')} does not have the pinned sha256.`,
      guidance: `Remove it: ${others.map((provider) => `.cache/library-sources/${provider}/`).join(', ')}.`,
    })
  const mismatches = results.flatMap((result) => result.mismatches)
  if (mismatches.length > 0) printFailure(mismatchFailure(mismatches, 'it was not kept'))
  const unreachable = results.filter((result) => result.unreachable !== undefined)
  if (unreachable.length > 0)
    printFailure({
      headline: `Could not download ${unreachable.map(({ provider }) => provider).join(', ')}.`,
      guidance: unreachable
        .map(({ provider, unreachable: reason }) => `${provider}: ${reason}`)
        .join('\n'),
    })
  return ready.length === results.length && refused.length + others.length === 0 ? 0 : 1
})

if (import.meta.main) process.exit(await Effect.runPromise(program))
