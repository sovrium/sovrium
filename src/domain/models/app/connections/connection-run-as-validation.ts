/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { connectionUsesOf } from './connection-usage-service'

/**
 * `runAs` names the author of a run's writes, never a person present, so a
 * per-user connection (`scope: user`, which uses the token of the person behind
 * the run) is not available to a `runAs` automation: it would lend a run the
 * personal token of an account nobody signed in as. Refused when the config is
 * validated, naming `runAs`, the automation and the connection. A connection
 * with the client-credentials grant belongs to the client and stays allowed.
 * Pure.
 */

interface ConnectionLike {
  readonly name: string
  readonly props?: unknown
}

interface AutomationLike {
  readonly name: string
  readonly runAs?: string | null | undefined
  readonly actions: ReadonlyArray<unknown>
}

/** Whether `connection` holds one token per user. */
const isPerUser = (connection: ConnectionLike): boolean => {
  const props = (connection.props ?? {}) as {
    readonly scope?: unknown
    readonly grantType?: unknown
  }
  return props.scope === 'user' && props.grantType !== 'clientCredentials'
}

/** The first `runAs` automation calling a per-user connection, as a message, or `true`. */
export const validateRunAsConnections = (app: {
  readonly automations?: ReadonlyArray<AutomationLike> | undefined
  readonly connections?: ReadonlyArray<ConnectionLike> | undefined
}): true | string => {
  const perUser = (app.connections ?? []).filter(isPerUser)
  const runAs = (app.automations ?? []).filter((automation) => typeof automation.runAs === 'string')
  const clash = perUser
    .flatMap((connection) =>
      connectionUsesOf(runAs, connection.name).map((use) => [use.name, connection.name] as const)
    )
    .at(0)
  if (clash === undefined) return true
  const [automation, connection] = clash
  return `Automation '${automation}' declares runAs, so it cannot use the per-user connection '${connection}' (scope: user): a run acting as an account has no person present to hold that token. Use an app-scoped connection, or remove runAs`
}
