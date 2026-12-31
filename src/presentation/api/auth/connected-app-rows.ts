/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a person's connection to an OAuth client looks like to a reader: who
 * vouches for the client, and what it reaches as her.
 *
 * Two screens say it, and they must say it the same way: the consent screen,
 * at the moment she connects a client, and the connected apps page (with the
 * operator console's list), for as long as the connection stands. Both read
 * the client's identity, and the tables and automations it reaches, from here.
 */

import { Data, Effect } from 'effect'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { listOAuthConnections } from '@/application/use-cases/auth/oauth-connections'
import {
  approvableOrganizations,
  reachApprovedFor,
} from '@/application/use-cases/auth/program-approval'
import { loadPausedAutomationNames } from '@/application/use-cases/automations/paused-automation-names'
import { asCaller, organizationRolesHeldBy } from '@/application/use-cases/tables/caller-reach'
import { synthesizeCallerSession } from '@/application/use-cases/tables/list-records-as-caller'
import { readerRowsOf } from '@/application/use-cases/tables/row-read-admission'
import { callerIdentityLookups } from '@/application/use-cases/tables/user-groups'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import {
  TABLE_TOOL_OPERATIONS,
  type TableToolOperation,
} from '@/domain/models/app/auth/mcp-tool-name-service'
import {
  connectedClientIdentity,
  displayedClientName,
} from '@/domain/models/app/auth/oauth-client-identity-service'
import { PASSKEY_SIGN_IN_METHOD } from '@/domain/models/app/auth/passkeys-service'
import { isOutsideTable } from '@/domain/models/app/tables/source-service'
import { mcpHttpToolsMountedIn } from '@/domain/models/process-env/mcp-http-tools'
import { automationsOfferedTo } from '@/presentation/api/runtime/automation-tool-authority'
import {
  authorityOnTable,
  lookUpAuthority,
  readerListsTable,
  tableToolIsOffered,
  type CallerAuthority,
} from '@/presentation/api/runtime/table-tool-authority'
import type {
  OAuthConnectionConsent,
  OAuthConnectionRecord,
} from '@/application/ports/repositories/auth/oauth-connection-repository'
import type { ConnectedAppRow } from '@/domain/models/api/auth/connected-apps'
import type { App, Table } from '@/domain/models/app'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'

/** The account a client acts as: its id and the role the records API sees. */
export interface ConnectedAccount {
  readonly userId: string
  readonly role: string
}

/**
 * What the AI tools offer an account, by name: every table one of whose tools
 * serves it, the tables whose read tools serve it, and the manual automations
 * it may start. A connection's reach is this, narrowed by its access choice
 * ({@link connectionReachOf}).
 */
export interface AiReach {
  readonly tables: readonly string[]
  readonly readableTables: readonly string[]
  readonly automations: readonly string[]
}

/** How the session a table's list is read with is named. */
const REACH_SESSION_LABEL = { id: 'oauth-reach-session', token: 'oauth-reach' } as const

/** The tables that have tools: an outside table offers none, so it is never named. */
const toolTables = (app: App): readonly Table[] =>
  (app.tables ?? []).filter((table) => !isOutsideTable(table))

/**
 * Which of `table`'s tools `tools/list` would offer the account, decided by
 * the very judgement the tools apply (`api/runtime/`): a read tool only where
 * her list of the table answers her (her read gate and at least one row, so a
 * table none of whose fields she may read is out), a write tool where its
 * grant admits her.
 */
const offeredOperations = (
  app: App,
  table: Table,
  authority: CallerAuthority,
  account: ConnectedAccount
) =>
  Effect.gen(function* () {
    const reader = synthesizeCallerSession(account.userId, REACH_SESSION_LABEL)
    const listsTable = yield* readerListsTable(app, table, authority, (identity) =>
      readerRowsOf(app, table.name, { session: reader, ...identity })
    )
    return TABLE_TOOL_OPERATIONS.filter((operation: TableToolOperation) =>
      tableToolIsOffered(app, table, operation, { authority, listsTable })
    )
  })

/**
 * The account's authority over the tables, looked up by the one lookup the MCP
 * tools make for her (`lookUpAuthority`).
 */
const reachAuthority = (app: App, account: ConnectedAccount, tables: readonly Table[]) =>
  lookUpAuthority(app, account, tables, callerIdentityLookups)

/**
 * What the AI tools offer the account (a table she reaches only through a
 * group or an assignment role included), by name. A client reaches the app
 * only through the AI tools, which exist only while they are mounted over HTTP
 * (MCP on, not over stdio): otherwise `undefined`, and nothing is looked up.
 */
export const aiReachOf = (app: App, account: ConnectedAccount) =>
  Effect.gen(function* () {
    if (!mcpHttpToolsMountedIn(yield* ProcessEnv)) return undefined
    const tables = toolTables(app)
    const authority = yield* reachAuthority(app, account, tables)
    const offered = yield* Effect.forEach(tables, (table) =>
      offeredOperations(app, table, authorityOnTable(authority, table), account)
    )
    const named = (keep: (operations: readonly TableToolOperation[]) => boolean) =>
      tables.filter((_, index) => keep(offered[index] ?? [])).map((table) => table.name)
    const pausedNames = yield* loadPausedAutomationNames
    const held = yield* organizationRolesHeldBy(account.userId)
    const reach: AiReach = {
      tables: named((operations) => operations.length > 0),
      readableTables: named((operations) => operations.includes('list')),
      automations: automationsOfferedTo(app, { role: account.role, held }, pausedNames),
    }
    return reach
  })

/**
 * A connection's reach: the account's, narrowed by what the connection may do.
 * Read only names the tables she may read and no automation, since an
 * automation is never read-only; read and change names all of it.
 */
export const connectionReachOf = (
  reach: AiReach | undefined,
  access: OAuthConnectionRecord['access']
): { readonly tables: readonly string[]; readonly automations: readonly string[] } => {
  if (reach === undefined) return { tables: [], automations: [] }
  return access === 'read'
    ? { tables: reach.readableTables, automations: [] }
    : { tables: reach.tables, automations: reach.automations }
}

/**
 * The judge of whether the AI tools would let an account change nothing,
 * built by the composition root from the tools themselves (`api/mcp/`): the
 * tools `tools/list` would offer it on a read-and-change connection, judged by
 * the read-only rule, in the organisation she works in (`reach`). `undefined`
 * when no AI tool is served over HTTP.
 */
export type AiChangeJudge = (
  account: ConnectedAccount,
  reach: OrganizationReach
) => Promise<boolean | undefined>

/** The judge could not answer (its reads failed). */
class AiChangeJudgeError extends Data.TaggedError('AiChangeJudgeError')<{
  readonly cause: unknown
}> {}

/**
 * Whether the AI tools would let the account change nothing. Such an account
 * is not asked what a client may do on the consent screen, and its connection
 * is read only. With no AI tool served there is nothing to judge, and the
 * answer is `false`: the person is asked.
 */
export const aiChangesNothingFor = (judge: AiChangeJudge | undefined, account: ConnectedAccount) =>
  judge === undefined
    ? Effect.succeed(false)
    : Effect.flatMap(OrganizationBoundary, (reach) =>
        Effect.tryPromise({
          try: () => judge(account, reach),
          catch: (cause) => new AiChangeJudgeError({ cause }),
        })
      ).pipe(Effect.map((changesNothing) => changesNothing === true))

/** The client's identity as the wire row carries it: an absent half is null. */
const rowIdentity = (record: OAuthConnectionRecord) => {
  const { identifiedBy, redirectOrigin } = connectedClientIdentity(record)
  return { identifiedBy: identifiedBy ?? null, redirectOrigin: redirectOrigin ?? null }
}

/** What the tools offer the account where one consent was given. */
type ReachWhereGiven = (consent: OAuthConnectionConsent) => AiReach | undefined

/** Where a consent is judged: the organisation it names, else how the session behind it was opened. */
const placeOf = ({ organizationId, fromPasskey }: OAuthConnectionConsent): string =>
  organizationId === undefined ? `none:${fromPasskey === true}` : `one:${organizationId}`

/**
 * What the tools offer the account in each organisation one of `consents` was
 * given for, judged there as the consent screen judged it, whichever one she
 * works in now: a client keeps the organisation it was given for. Nothing in one
 * she has left. A consent naming none is judged as the token it covers is, by
 * the session it was given from too. Each organisation is judged once, over one
 * read of her memberships; in an app serving none, the account is judged once, as
 * it is.
 */
const reachWhereGiven = (
  app: App,
  account: ConnectedAccount,
  consents: ReadonlyArray<OAuthConnectionConsent>
) =>
  Effect.gen(function* () {
    if (!mcpHttpToolsMountedIn(yield* ProcessEnv)) return (() => undefined) as ReachWhereGiven
    const { userId } = account
    const judged = aiReachOf(app, account)
    const hers = yield* approvableOrganizations(app, userId)
    if (hers === undefined) {
      const reach = yield* judged
      return (() => reach) as ReachWhereGiven
    }
    const places = new Map(consents.map((consent) => [placeOf(consent), consent]))
    const reaches = yield* Effect.forEach(places, ([place, { organizationId, fromPasskey }]) => {
      const organization = hers.find(({ id }) => id === organizationId)
      const signInMethod = fromPasskey === true ? PASSKEY_SIGN_IN_METHOD : undefined
      const reach =
        organization !== undefined
          ? judged.pipe(withinReach(reachApprovedFor(app, userId, organization)))
          : organizationId === undefined
            ? judged.pipe(asCaller(app, { userId, byKey: true, signInMethod }))
            : Effect.undefined
      return Effect.map(reach, (offered) => [place, offered] as const)
    })
    const byPlace = new Map(reaches)
    return ((consent) => byPlace.get(placeOf(consent))) as ReachWhereGiven
  })

/** The consents of a connection; its own access, given for no organisation, where none names one. */
const consentsOf = ({
  consents,
  access,
  fromPasskey = false,
}: OAuthConnectionRecord): readonly OAuthConnectionConsent[] =>
  consents ?? [{ organizationId: undefined, access, fromPasskey }]

/** The names of `declared`, in the config's order, that one of `lists` holds. */
const namedInAny = (
  declared: ReadonlyArray<{ readonly name: string }> | undefined,
  lists: ReadonlyArray<readonly string[]>
): readonly string[] => {
  const names = new Set(lists.flat())
  return (declared ?? []).map(({ name }) => name).filter((name) => names.has(name))
}

/** Whatever a connection reaches in any of the organisations it was given for, each under its own access. */
const reachInAll = (app: App, record: OAuthConnectionRecord, reachIn: ReachWhereGiven) => {
  const reached = consentsOf(record).map((consent) =>
    connectionReachOf(reachIn(consent), consent.access)
  )
  return {
    tables: namedInAny(
      app.tables,
      reached.map(({ tables }) => tables)
    ),
    automations: namedInAny(
      app.automations,
      reached.map(({ automations }) => automations)
    ),
  }
}

/** One connection as the wire row: identity as the consent screen says it, and its reach now. */
const rowOf = (
  record: OAuthConnectionRecord,
  role: string,
  reach: ReturnType<typeof connectionReachOf>
): ConnectedAppRow => ({
  id: record.clientRowId,
  name: displayedClientName(record.name) ?? null,
  ...rowIdentity(record),
  connectedAt: record.connectedAt.toISOString(),
  lastActiveAt: record.lastActiveAt?.toISOString() ?? null,
  role,
  ...reach,
  access: record.access,
})

/**
 * The connections as rows, newest first, each beside the person it belongs
 * to: `userId`'s own when given, every person's otherwise. The role, the tables
 * and the automations are read when the list is answered, as the AI tools would
 * judge each connection now, so a demotion shows at once.
 */
export const connectedAppRows = Effect.fn('auth.connected-app-rows')(function* (
  app: App,
  userId?: string
) {
  const records = yield* listOAuthConnections(userId)
  const people = [...Map.groupBy(records, (record) => record.userId)]
  const accounts = yield* Effect.forEach(people, ([person, theirs]) =>
    Effect.gen(function* () {
      const account = { userId: person, role: yield* getUserRole(person, app) }
      const reachIn = yield* reachWhereGiven(app, account, theirs.flatMap(consentsOf))
      return [person, { role: account.role, reachIn }] as const
    })
  )
  const byPerson = new Map(accounts)
  return records.flatMap((record) => {
    const account = byPerson.get(record.userId)
    return account === undefined
      ? []
      : [
          {
            userId: record.userId,
            row: rowOf(record, account.role, reachInAll(app, record, account.reachIn)),
            organizations: record.organizations,
          },
        ]
  })
})
