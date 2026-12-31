/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What every `sovrium organizations` verb starts from: the app's config, its
 * database brought forward, and the services a server would give the verb.
 * Every import that reaches the database is dynamic, as in the other verbs.
 */

import { Effect } from 'effect'
import { applyDatabaseMigrations, refuse } from '@/cli/commands/app-prelude'
import { asNotifyingCommand } from '@/cli/commands/seed/writing-command'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import type { App } from '@/domain/models/app'
import type { RequestServices } from '@/infrastructure/server/request-services'

/** How long a verb waits for the automations its writes started, before it stops them. */
const RUNS_GRACE_MS = 60_000

export const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/**
 * The app the verb works on, over a database brought up to its config: the
 * config a start would read, from a file or the environment. An app serving no
 * customer organisation has none to work on.
 */
export const preparedInstall = async (configFile: string | undefined): Promise<App> => {
  const { parseAppSchema } = await import('@/cli/runtime/schema-loader')
  const { decodeAppConfigObject } = await import('@/application/use-cases/config/decode-app-config')
  const decoded = decodeAppConfigObject(await parseAppSchema('organizations', configFile))
  if (!decoded.valid) return refuse(`Error: Validation failed.\n\n${decoded.report.join('\n')}`)
  const { app, authoredTableIds } = decoded
  if (!servesOrganizations(app)) {
    return refuse(
      'Error: This app serves no customer organisations: it declares no `auth.organizations`.'
    )
  }
  await applyDatabaseMigrations(app, { authoredTableIds }).catch((error: unknown) =>
    refuse(`Error: The database could not be prepared: ${describeError(error)}`)
  )
  return app
}

/**
 * Run `use` with a runner over the install's own services. Everything it
 * writes is told to a server running on the same database, and the automations
 * its writes started have run, before this runtime and its connections are let
 * go. A failure stops the command.
 */
export const onInstall = async <A>(
  app: App,
  use: (run: <B, E>(program: Effect.Effect<B, E, RequestServices>) => Promise<B>) => Promise<A>
): Promise<A> => {
  const { createDomainRuntime } = await import('@/infrastructure/server/domain-runtime')
  const { runToTheEndOnDomain, servicesOfNobody } =
    await import('@/infrastructure/server/request-services')
  const runtime = createDomainRuntime(app)
  try {
    const context = servicesOfNobody(await runtime.context(), app)
    return await use(async (program) => {
      const outcome = await asNotifyingCommand(() =>
        runToTheEndOnDomain(context, Effect.result(program), RUNS_GRACE_MS)
      )
      return outcome._tag === 'Success'
        ? outcome.success
        : refuse(`Error: ${describeError(causeOf(outcome.failure))}`)
    })
  } finally {
    await runtime.dispose()
  }
}

/** The error under the tagged one a repository failed with, whose own message says nothing. */
const causeOf = (failure: unknown): unknown =>
  failure instanceof Error && failure.message === '' && 'cause' in failure && failure.cause
    ? failure.cause
    : failure
