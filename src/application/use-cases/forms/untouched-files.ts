/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The file questions an edit left alone.
 *
 * Their stored answers go through the edit with the others, so a required
 * question still counts as answered and a calculation still reads it. The
 * record's own field is then not written at all: it keeps the file it holds,
 * replaced or cleared since. The submission keeps its answer, less any file
 * that is stored no more.
 */

import { Effect } from 'effect'
import { StorageService } from '@/application/ports/services/storage-service'
import { referencesInCell } from '@/domain/models/app/buckets/attachment-reference-service'
import { logError } from '@/infrastructure/logging/logger'

type Answers = Readonly<Record<string, unknown>>

/** An answer less its files that are gone; `undefined` once none is left. */
const lessGone = (value: unknown, isGone: (key: string) => boolean): unknown => {
  const holdsGone = (entry: unknown) => referencesInCell(entry).some(isGone)
  if (!Array.isArray(value)) return holdsGone(value) ? undefined : value
  const left = value.filter((entry) => !holdsGone(entry))
  return left.length === 0 && value.length > 0 ? undefined : left
}

/** `answers`, those to `untouched` keeping only the files that are still stored. */
export const withoutGoneFiles = Effect.fn('forms.without-gone-files')(function* (
  answers: Answers,
  untouched: ReadonlySet<string>
) {
  const keys = [...untouched].flatMap((name) => referencesInCell(answers[name]))
  if (keys.length === 0) return answers
  const storage = yield* StorageService
  const stored = yield* storage.catalogBuckets(keys).pipe(
    Effect.map((found): ReadonlySet<string> => new Set(found.keys())),
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[forms] the files an edit keeps could not be looked up', cause))
    ),
    // effect-swallow: an unreadable catalogue tells nothing gone, so the submission keeps its answer as it was; logged just above.
    Effect.orElseSucceed((): ReadonlySet<string> => new Set(keys))
  )
  return Object.fromEntries(
    Object.entries(answers)
      .map(
        ([name, value]) =>
          [name, untouched.has(name) ? lessGone(value, (key) => !stored.has(key)) : value] as const
      )
      .filter(([name, value]) => value !== undefined || !untouched.has(name))
  )
})
