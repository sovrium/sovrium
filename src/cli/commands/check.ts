/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium check <config> --as <role|anyone> [--about <name>] [--json]`
 *
 * Says what one person may see, add, change and delete in the app, from the
 * configuration alone: no server, no database, no browser. The verdicts are
 * the running app's own, asked through the table permissions use-case
 * (`access-check-program`); this file reads the config, refuses what cannot
 * be answered, and prints. Exit 0 for an answer, 1 for a refusal.
 */

import { resolve } from 'node:path'
import { Effect } from 'effect'
import { defineFlags, flag } from '@/cli/runtime/flag-schema'
import { CliRefusal, fromAsyncValue, stopCommand, withFlags } from '@/cli/runtime/run-command'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  ACCESS_CHECK_ANYONE,
  AccessCheckAnswerSchema,
} from '@/domain/models/api/tables/access-check'
import {
  accessCheckJson,
  accessCheckText,
} from '@/domain/models/app/tables/access-check-answer-service'
import { printLine } from '@/infrastructure/logging/cli-output'
import { loadConfigForValidationWithSources } from './validate'
import { discoverValidationConfig } from './validate-report'
import type { App } from '@/domain/models/app'

/** The flags `sovrium check` reads. */
export const checkFlags = defineFlags({
  as: flag.path('--as'),
  about: flag.path('--about'),
})

/** The decoded app, or a stop printing why the configuration does not validate. */
const loadApp = async (configFile: string): Promise<App> => {
  const { parsed, refSources } = await loadConfigForValidationWithSources(configFile)
  const { decodeAppConfigObject } = await import('@/application/use-cases/config/decode-app-config')
  const decoded = decodeAppConfigObject(parsed, { refSources, configFile: resolve(configFile) })
  if (!decoded.valid)
    return stopCommand(1, `Error: Validation failed.\n\n${decoded.report.join('\n')}`)
  return decoded.app
}

/** Handle `sovrium check`. */
export const handleCheckCommand = withFlags(checkFlags, ({ configFile, flags, json }) =>
  Effect.gen(function* () {
    const { as } = flags
    if (as === undefined)
      return yield* new CliRefusal({
        headline: 'Say who to check as: a role the app has, or a visitor who is not signed in.',
        guidance: `sovrium check <path> --as <role|${ACCESS_CHECK_ANYONE}> [--about <name>] [--json]`,
      })
    const app = yield* fromAsyncValue(async () =>
      loadApp(configFile ?? (await discoverValidationConfig()))
    )
    const { createAccessCheckProgram, AccessCheckRefusal } = yield* fromAsyncValue(
      () => import('@/application/use-cases/tables/access-check-program')
    )
    // A refusal is the answer "this cannot be asked"; any other failure is the crash path.
    const answer = yield* createAccessCheckProgram(app, { as, about: flags.about }).pipe(
      Effect.catch((error) =>
        error instanceof AccessCheckRefusal
          ? Effect.fail(new CliRefusal({ headline: error.headline, guidance: error.guidance }))
          : Effect.die(error)
      )
    )
    const shaped = decodeOrThrow(AccessCheckAnswerSchema)(answer)
    printLine(json === true ? accessCheckJson(shaped) : accessCheckText(shaped))
    return undefined
  }).pipe(Effect.withSpan('cli.check'))
)
