#!/usr/bin/env bun
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Write and stage the release the release job commits (`Cut the Release` in
 * `.github/workflows/ci.yml`), from the analysis `Release Gates` published.
 *
 * The notes come from that file and are not computed again: what the reviewer
 * of the `release-cut` environment read before approving is what ships.
 *
 * It does not commit, tag or push. The job does, once a token exists, so no
 * script of the tree ever runs beside that token.
 *
 * Usage:
 *   bun run scripts/release/cut-release.ts --analysis <file> --version X.Y.Z
 *
 * Exit codes: 0 written and staged, 1 refused (the message says why).
 */

import { readFile } from 'node:fs/promises'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { CommandServiceLive } from '../lib/effect/command-service'
import {
  describeCommandError,
  ReleaseAborted,
  stageReleaseFiles,
  writeReleaseFiles,
} from './release-files'

const Analysis = Schema.fromJsonString(
  Schema.Struct({ newVersion: Schema.String, changelog: Schema.String })
)

const valueOf = (args: readonly string[], flag: string): string | undefined => {
  const index = args.indexOf(flag)
  return index === -1 ? undefined : args[index + 1]
}

const cut = (args: readonly string[]) =>
  Effect.gen(function* () {
    const file = valueOf(args, '--analysis')
    const version = valueOf(args, '--version')
    if (file === undefined || version === undefined) {
      return yield* new ReleaseAborted({
        message: 'Usage: bun run scripts/release/cut-release.ts --analysis <file> --version X.Y.Z',
      })
    }
    const text = yield* Effect.tryPromise({
      try: () => readFile(file, 'utf-8'),
      catch: () => new ReleaseAborted({ message: `Cannot read the analysis ${file}.` }),
    })
    const analysis = yield* Schema.decodeEffect(Analysis)(text).pipe(
      Effect.mapError(
        (error) => new ReleaseAborted({ message: `${file} is not an analysis: ${error.message}` })
      )
    )
    if (analysis.newVersion !== version) {
      return yield* new ReleaseAborted({
        message: `The analysis is for ${analysis.newVersion}, and the release is ${version}.`,
      })
    }
    yield* writeReleaseFiles({
      version,
      section: analysis.changelog,
      date: new Date().toISOString().slice(0, 10),
      onWrite: (path) => console.log(`  ${path}`),
    })
    yield* stageReleaseFiles
    console.log(`Release ${version} is staged.`)
    return 0
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        printStderr(error._tag === 'ReleaseAborted' ? error.message : describeCommandError(error))
        return 1
      })
    ),
    Effect.provide(CommandServiceLive)
  )

if (import.meta.main) process.exit(await Effect.runPromise(cut(process.argv.slice(2))))
