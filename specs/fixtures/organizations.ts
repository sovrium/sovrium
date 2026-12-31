/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An app serving two customer organisations, with everyone a spec needs to
 * show that one never sees the other (ADR-185, DEC-2028). Reached through the
 * `startTenantApp` fixture:
 *
 * ```ts
 * eachDialect('A record of another organisation is missing', (dialect) => {
 *   test('…', async ({ startTenantApp }) => {
 *     const scene = await startTenantApp(app, { databaseEngine: dialect })
 *     const { invoices } = await scene.seedMarkers({ invoices: { field: 'number' } })
 *     const path = `/api/tables/invoices/records/${invoices.b.id}`
 *     expect((await scene.people.memberB.request.get(path)).status()).toBe(200)
 *     expect((await scene.people.memberA.request.get(path)).status()).toBe(404)
 *   })
 * })
 * ```
 *
 * ## Who is there
 *
 * | Person       | App role | Organisation A | Organisation B | Works in |
 * | ------------ | -------- | -------------- | -------------- | -------- |
 * | `ownerA`     | default  | owner          |                | A        |
 * | `memberA`    | default  | member         |                | A        |
 * | `ownerB`     | default  |                | owner          | B        |
 * | `memberB`    | default  |                | member         | B        |
 * | `both`       | default  | member         | owner          | A        |
 * | `none`       | default  |                |                | none     |
 * | `admin`      | admin    |                |                | none     |
 * | `adminOwner` | admin    |                | owner          | B        |
 *
 * A has ONE owner, for what the last owner may not do; B has three. Each holds
 * her own cookies in her own request context. `scene.visitor` has no account.
 *
 * ## Two kinds of helper
 *
 * **Setting the scene** (everything directly on `scene`). These write the database, never a tenant
 * route, so a spec about one route does not go red for another. A helper that finds its column
 * missing (an app started without the key, an engine without that part) stops with a message naming
 * the column and the part of ADR-185 it belongs to.
 *
 * **The behaviour under test** (`scene.underTest`). These go through the
 * contract: the routes of `src/domain/models/api/auth/organizations/`, the key
 * and device routes, the command that erases. Each expects to succeed and
 * stops with the answer it got, or when a key lost a limit it was asked for. To assert a REFUSAL, send the request through
 * the person's own `request` and read the status.
 *
 * ## What a spec must know
 *
 * - An organisation written by the scene has no record in
 *   `auth.organizations.table`: only opening one through the engine creates it.
 *   Add one with `seedRecord` when the spec reads it.
 * - Read `person.request` at each use. `restart` gives the server a new address,
 *   and everyone a new context on it with the same cookies.
 * - Every person's address counts as verified, unless `addPerson` is told
 *   otherwise.
 * - `signInAgain` is a second device: a second session of the same account, with
 *   its own cookies. It works where the engine puts a new session; `workIn`
 *   moves every session of the person, and `worksIn` stops when they differ.
 * - `seedRecord` and `seedMarkers` take a table by its name in the app, computed
 *   fields or not: they write where its rows are stored (`<name>_base` behind
 *   the view, for a table with a lookup, a rollup or a count).
 */

import { expect } from '@playwright/test'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { belongsToOrganizations } from '@/domain/models/app/auth/organizations-service'
import { getPhysicalTableName } from '@/infrastructure/database/lookup/lookup-field-kinds'
import { captureCliCommand } from './cli'
import { defaultDialect } from './default-database'
import { installEnvOf } from './install-env'
import {
  holds,
  insertRow,
  markerOf,
  memberRow,
  missingEnginePiece,
  ORGANIZATION_COLUMN,
  organizationRow,
  selectRows,
  tablesHolding,
  unsuccessfulAnswer,
  updateRows,
  type OrganizationKey,
  type SceneOrganization,
  type Statement,
} from './organizations-core'
import type { DatabaseDialect } from './dialect-parameterize'
import type { MailpitEmail, MailpitHelper } from './email'
import type { ExecuteQueryFn, ServerFixtures, StartedServer } from './types'
import type { ApiKeyScope, RequestedKeyScope } from '@/domain/models/api/auth/api-keys'
import type { AppEncoded } from '@/domain/models/app'
import type { OrganizationRole } from '@/domain/models/app/auth/organizations-service'
import type { Table } from '@/domain/models/app/tables'
import type { APIRequest, APIRequestContext, APIResponse, Page } from '@playwright/test'

export type { SceneOrganization }

/** Everyone the scene signs up, and where she belongs. */
const CAST = {
  ownerA: { a: 'owner' },
  memberA: { a: 'member' },
  ownerB: { b: 'owner' },
  memberB: { b: 'member' },
  both: { a: 'member', b: 'owner' },
  none: {},
  admin: { appRole: 'admin' },
  adminOwner: { b: 'owner', appRole: 'admin' },
} as const satisfies Readonly<Record<string, CastEntry>>

interface CastEntry {
  readonly a?: OrganizationRole
  readonly b?: OrganizationRole
  readonly appRole?: string
}

export type PersonName = keyof typeof CAST

const PASSWORD = 'Tenant-Scene-2026!'
const DAY_IN_MS = 86_400_000

/** A signed-in person. */
export interface ScenePerson {
  readonly userId: string
  readonly name: string
  readonly email: string
  readonly password: string
  /** Her requests, on the server running now. Read it at each use. */
  readonly request: APIRequestContext
}

/** A key, and requests that carry it instead of a session. */
export interface SceneKey {
  readonly key: string
  readonly id: string
  readonly request: APIRequestContext
}

/** One record of one organisation. */
export interface SeededRecord {
  readonly id: string | number
  readonly marker: string
}

/** How `seedMarkers` fills one table. */
export interface MarkedTable {
  /** The text field that carries the marker word. */
  readonly field: string
  /** Values for the other fields, the same in both records. */
  readonly values?: Readonly<Record<string, unknown>>
}

type StartServer = ServerFixtures['startServerWithSchema']
type StartOptions = NonNullable<Parameters<StartServer>[1]>
type Values = Readonly<Record<string, unknown>>

export interface TenantAppOptions extends StartOptions {
  /** Sign up only these people, for a spec that needs few of them. Default: everyone. */
  readonly people?: readonly PersonName[]
}

/** What `addPerson` may be told of the person. */
export interface AddedPerson {
  readonly appRole?: string
  /** Whether her address counts as proved. Default: it does. */
  readonly verified?: boolean
}

/** The helpers that go through the behaviour under test, and expect it to work. */
export interface TenantBehaviour {
  /** `POST /api/organizations`, as the person. */
  readonly openOrganization: (
    person: ScenePerson,
    input: { readonly name: string; readonly record?: Values; readonly owner?: string }
  ) => Promise<SceneOrganization>
  /** `POST /api/organizations/active`, as the person. */
  readonly chooseOrganization: (
    person: ScenePerson,
    organization: SceneOrganization
  ) => Promise<void>
  /** `POST /api/organizations/{id}/invitations`, as an owner; answers the invitation's id. */
  readonly invite: (
    owner: ScenePerson,
    organization: SceneOrganization,
    invitation: { readonly email: string; readonly role: OrganizationRole }
  ) => Promise<string>
  /** `POST /api/organizations/invitations/{id}/accept`, as the person invited. */
  readonly accept: (person: ScenePerson, invitationId: string) => Promise<void>
  /**
   * `POST /api/auth/api-key/create`, as the person. A key may carry no scope, or be
   * limited to an organisation, to records or to automations; it then shows its limits.
   */
  readonly mintKey: (person: ScenePerson, scope?: ApiKeyScope) => Promise<SceneKey>
  /**
   * The sign-in from the binary, whole: the program asks for a code, the person
   * approves it for an organisation, the program redeems it for a key.
   */
  readonly signInFromBinary: (
    person: ScenePerson,
    choice?: { readonly organization?: SceneOrganization; readonly scope?: RequestedKeyScope }
  ) => Promise<SceneKey>
  /** `POST /api/organizations/{id}/close`, as an owner; answers the closing date. */
  readonly close: (owner: ScenePerson, organization: SceneOrganization) => Promise<string>
  /** `sovrium organizations erase`, on the server's own install and storage; it has no route. */
  readonly erase: (organization: SceneOrganization) => Promise<void>
}

export interface TenantScene {
  readonly dialect: DatabaseDialect
  /** The server running now. */
  readonly server: StartedServer
  readonly organizations: Readonly<Record<OrganizationKey, SceneOrganization>>
  /** The people signed up; reading one the options left out stops the spec. */
  readonly people: Readonly<Record<PersonName, ScenePerson>>
  /** Requests of somebody with no account. Read it at each use, as a person's. */
  readonly visitor: APIRequestContext

  /**
   * Sign one more person up, belonging to no organisation. With `verified:
   * false` her address is not proved; in an app that asks for a proved one her
   * `request` then carries no session.
   */
  readonly addPerson: (label: string, options?: AddedPerson) => Promise<ScenePerson>
  /**
   * Sign a person in on one more device: the same account, a session and
   * requests of its own.
   */
  readonly signInAgain: (person: ScenePerson) => Promise<ScenePerson>
  /** Write one more organisation, with its people. Nobody starts working in it. */
  readonly createOrganization: (
    name: string,
    members: readonly (readonly [person: ScenePerson, role: OrganizationRole])[]
  ) => Promise<SceneOrganization>
  /** Write one more membership. */
  readonly addMember: (
    organization: SceneOrganization,
    person: ScenePerson,
    role: OrganizationRole
  ) => Promise<void>
  /** Make every session of the person work in this organisation, or in none. */
  readonly workIn: (
    person: ScenePerson,
    organization: SceneOrganization | undefined
  ) => Promise<void>
  /** The organisation the person's sessions name, read back from the database. */
  readonly worksIn: (person: ScenePerson) => Promise<string | undefined>
  /**
   * Write one record of a table, named as the app names it. A record of a
   * customer table names its organisation; one of a shared table names none.
   */
  readonly seedRecord: (
    table: string,
    values: Values,
    organization?: SceneOrganization
  ) => Promise<string | number>
  /** Write one record per organisation in each customer table, each with its own marker word. */
  readonly seedMarkers: <const Table extends string>(
    tables: Readonly<Record<Table, MarkedTable>>
  ) => Promise<Readonly<Record<Table, Readonly<Record<OrganizationKey, SeededRecord>>>>>
  /** Read an engine table as the database holds it: `rows('auth.member', { user_id })`. */
  readonly rows: (table: string, where?: Values) => Promise<readonly Record<string, unknown>[]>
  /** How many rows each table holds for an organisation, the app's and the engine's; empty ones left out. */
  readonly countRowsOf: (
    organization: SceneOrganization
  ) => Promise<Readonly<Record<string, number>>>
  /** The table saying which organisations are closed or erased, as `rows` takes it. */
  readonly closingTable: () => Promise<string>
  /** Make a closed organisation one that closed this many days ago. */
  readonly moveClosingDateBack: (organization: SceneOrganization, days: number) => Promise<void>
  /** Stop the server and start it on the same database, with another app or environment if given. */
  readonly restart: (change?: {
    readonly app?: AppEncoded
    readonly env?: Readonly<Record<string, string>>
  }) => Promise<void>
  /** Sign the test's page in as a person, or out with none. */
  readonly showPageAs: (person: ScenePerson | undefined) => Promise<void>
  /** An address of this test nobody has an account for, whose messages `waitForMail` reads. */
  readonly address: (label: string) => string
  /** The newest message sent to an address, once it has arrived. */
  readonly waitForMail: (
    to: string,
    matches?: (email: MailpitEmail) => boolean
  ) => Promise<MailpitEmail>

  readonly underTest: TenantBehaviour
}

/** What the scene is built on, handed over by the `startTenantApp` fixture. */
export interface TenantSceneTools {
  readonly startServer: StartServer
  readonly executeQuery: ExecuteQueryFn
  readonly mailpit: MailpitHelper
  readonly apiRequest: APIRequest
  readonly page: Page
  /** The origin a browser on the running server's app is on. */
  readonly browserOrigin: () => string
  /** Closers the fixture runs at the end of the test. */
  readonly cleanups: (() => Promise<void>)[]
}

/** The scene while it runs: what changes, and what every helper reaches. */
interface Stage {
  readonly tools: TenantSceneTools
  readonly dialect: DatabaseDialect
  readonly options: StartOptions
  /** The app and the server running now. */
  readonly now: { app: AppEncoded; server: StartedServer }
  /** Every open context, by whose it is, with the key it carries; `restart` replaces them. */
  readonly contexts: Map<string, { readonly context: APIRequestContext; readonly key?: string }>
}

// --- Requests ----------------------------------------------------------------

/** Whose context somebody with no account uses, and the program signing in from the binary. */
const VISITOR = 'the visitor'

type ContextState = Awaited<ReturnType<APIRequestContext['storageState']>>

const openContext = async (
  stage: Stage,
  whose: string,
  { cookies, key }: { readonly cookies?: ContextState; readonly key?: string } = {}
): Promise<APIRequestContext> => {
  const context = await stage.tools.apiRequest.newContext({
    baseURL: stage.now.server.url,
    extraHTTPHeaders: {
      origin: stage.tools.browserOrigin(),
      ...(key === undefined ? {} : { 'x-api-key': key }),
    },
    // As `request` does: a spec reads a redirect rather than following it.
    maxRedirects: 0,
    ...(cookies === undefined ? {} : { storageState: cookies }),
  })
  stage.contexts.set(whose, { context, ...(key === undefined ? {} : { key }) })
  return context
}

const contextOf = (stage: Stage, whose: string): APIRequestContext => {
  const held = stage.contexts.get(whose)
  if (held === undefined) throw new Error(`startTenantApp: no request context for ${whose}`)
  return held.context
}

/** The body of an answer that succeeded, or an error saying what came instead. */
const succeeded = async <Body>(request: string, answer: APIResponse): Promise<Body> => {
  const body = await answer.text()
  if (!answer.ok()) throw unsuccessfulAnswer(request, { status: answer.status(), body })
  return (body === '' ? undefined : JSON.parse(body)) as Body
}

// --- The database ------------------------------------------------------------

const run = async (
  stage: Stage,
  statement: Statement
): Promise<{ readonly rows: Record<string, unknown>[]; readonly rowCount: number }> =>
  stage.tools.executeQuery(statement.sql, [...statement.params])

const tablesWith = async (stage: Stage, column: string): Promise<readonly string[]> =>
  (await run(stage, tablesHolding(stage.dialect, column))).rows.map((row) => String(row['table']))

/**
 * Where the rows of a table are stored: behind a view when it has computed
 * fields. A name the app does not declare is taken as the stored one.
 */
const storedTable = (app: AppEncoded, name: string): string => {
  const declared = app.tables?.find((table) => table.name === name)
  return declared === undefined
    ? sanitizeTableName(name)
    : getPhysicalTableName(declared as unknown as Table)
}

const seedRecordOn =
  (stage: Stage): TenantScene['seedRecord'] =>
  async (table, values, organization) => {
    const { app } = stage.now
    const customers = belongsToOrganizations(app, table)
    if (customers !== (organization !== undefined)) {
      throw new Error(
        customers
          ? `seedRecord: a record of ${table} belongs to an organisation; name it`
          : `seedRecord: ${table} is common to every organisation; its records name none`
      )
    }
    const physical = storedTable(app, table)
    if (
      customers &&
      !holds(stage.dialect, await tablesWith(stage, ORGANIZATION_COLUMN), physical)
    ) {
      throw missingEnginePiece(`the column ${ORGANIZATION_COLUMN} of the table ${table}`)
    }
    const { rows } = await run(
      stage,
      insertRow(stage.dialect, physical, {
        ...values,
        ...(organization === undefined ? {} : { [ORGANIZATION_COLUMN]: organization.id }),
      })
    )
    return rows[0]?.['id'] as string | number
  }

const countRowsOn =
  (stage: Stage): TenantScene['countRowsOf'] =>
  async (organization) => {
    const counts: Record<string, number> = {}
    for (const table of await tablesWith(stage, ORGANIZATION_COLUMN)) {
      const { rows } = await run(
        stage,
        selectRows(stage.dialect, table, { [ORGANIZATION_COLUMN]: organization.id })
      )
      if (rows.length > 0) counts[table] = rows.length
    }
    return counts
  }

/**
 * Where the engine keeps the day an organisation closed, found by its two
 * columns, so no spec depends on its name.
 */
const closingTable = async (stage: Stage): Promise<string> => {
  const organized = await tablesWith(stage, ORGANIZATION_COLUMN)
  const found = (await tablesWith(stage, 'closed_at')).filter(
    (table) =>
      /^(auth|system)[._]/.test(table) &&
      !table.endsWith('access_requests') &&
      organized.includes(table)
  )
  if (found.length === 0) {
    throw missingEnginePiece('the stored closing date of an organisation')
  }
  if (found.length > 1) {
    throw new Error(`closingTable: which of ${found.join(', ')} holds the closing date?`)
  }
  return found[0]!
}

const moveClosingDateBackOn =
  (stage: Stage): TenantScene['moveClosingDateBack'] =>
  async (organization, days) => {
    const { rowCount } = await run(
      stage,
      updateRows(
        stage.dialect,
        await closingTable(stage),
        { closed_at: new Date(Date.now() - days * DAY_IN_MS) },
        { [ORGANIZATION_COLUMN]: organization.id }
      )
    )
    if (rowCount === 0) throw new Error(`moveClosingDateBack: ${organization.name} is not closed`)
  }

// --- People and organisations ------------------------------------------------

/** Sign in with the scene's password, on a context that has no session yet. */
const signIn = async (context: APIRequestContext, email: string): Promise<void> => {
  const signedIn = await context.post('/api/auth/sign-in/email', {
    data: { email, password: PASSWORD },
  })
  if (!signedIn.ok()) {
    throw new Error(
      `startTenantApp: ${email} could not sign in (${signedIn.status()}: ${await signedIn.text()})`
    )
  }
}

/** A person whose requests go through the context held for `whose`. */
const personOn = (
  stage: Stage,
  whose: string,
  { userId, name, email }: Pick<ScenePerson, 'userId' | 'name' | 'email'>
): ScenePerson => ({
  userId,
  name,
  email,
  password: PASSWORD,
  get request() {
    return contextOf(stage, whose)
  },
})

/**
 * Sign up, asking again while the answer is 429. Every person of a scene comes
 * from one address, which may open 20 accounts a window: a regression casting
 * people at each step reaches it once its steps run fast enough, whatever the
 * window. A refused sign-up counts for nothing, so the next ones get through.
 * An address per person is not to be had: the server reads it off the socket, a
 * request context cannot choose its own, and believing a header instead means
 * declaring a proxy, which changes the cookies and origins under test.
 */
const signUp = async (
  context: APIRequestContext,
  data: { readonly email: string; readonly password: string; readonly name: string }
): Promise<APIResponse> => {
  const ask = () => context.post('/api/auth/sign-up/email', { data })
  const held = { answer: await ask() }
  if (held.answer.status() !== 429) return held.answer
  await expect
    .poll(async () => (held.answer = await ask()).status(), {
      message: `${data.name} signs up once the window of her address has moved`,
      timeout: 20_000,
    })
    .not.toBe(429)
  return held.answer
}

const addPersonOn =
  (stage: Stage): TenantScene['addPerson'] =>
  async (label, { appRole, verified = true } = {}) => {
    const email = stage.tools.mailpit.email(label.toLowerCase())
    const name = `Person ${label}`
    const context = await openContext(stage, email)
    const signedUp = await signUp(context, { email, password: PASSWORD, name })
    if (!signedUp.ok()) {
      throw new Error(
        `startTenantApp: ${label} could not sign up (${signedUp.status()}: ${await signedUp.text()}). ` +
          'The scene needs open sign-up and an emailAndPassword strategy; to test a closed app, ' +
          'start it open and close it with `restart({ app })`.'
      )
    }
    const { user, token } = (await signedUp.json()) as { user: { id: string }; token?: string }
    await run(
      stage,
      updateRows(
        stage.dialect,
        'auth.user',
        {
          email_verified: verified,
          ...(appRole === undefined ? {} : { role: appRole }),
        },
        { id: user.id }
      )
    )
    // An app asking for a verified address opens no session at sign-up.
    if (!token && verified) await signIn(context, email)
    return personOn(stage, email, { userId: user.id, name, email })
  }

const signInAgainOn =
  (stage: Stage): TenantScene['signInAgain'] =>
  async (person) => {
    // Under a name of its own, so `restart` moves each device with its cookies.
    const whose = `${person.email} on device ${stage.contexts.size + 1}`
    await signIn(await openContext(stage, whose), person.email)
    return personOn(stage, whose, person)
  }

const addMemberOn =
  (stage: Stage): TenantScene['addMember'] =>
  async (organization, { userId }, role) => {
    await run(stage, memberRow(stage.dialect, { organization, userId, role }))
  }

const createOrganizationOn =
  (stage: Stage): TenantScene['createOrganization'] =>
  async (name, members) => {
    const organization = { id: crypto.randomUUID(), name }
    await run(stage, organizationRow(stage.dialect, organization))
    for (const [person, role] of members) await addMemberOn(stage)(organization, person, role)
    return organization
  }

const workInOn =
  (stage: Stage): TenantScene['workIn'] =>
  async ({ userId }, organization) => {
    await run(
      stage,
      updateRows(
        stage.dialect,
        'auth.session',
        { active_organization_id: organization?.id ?? null },
        { user_id: userId }
      )
    )
  }

/** Sign the cast up, write the two organisations, and put everyone to work. */
const castPeople = async (stage: Stage, names: readonly PersonName[]) => {
  const signedUp = new Map<PersonName, ScenePerson>()
  for (const name of names) {
    const { appRole }: CastEntry = CAST[name]
    signedUp.set(name, await addPersonOn(stage)(name, appRole === undefined ? {} : { appRole }))
  }
  const membersOf = (key: OrganizationKey) =>
    [...signedUp].flatMap(([name, person]) => {
      const role = (CAST[name] as CastEntry)[key]
      return role === undefined ? [] : [[person, role] as const]
    })
  const organizations = {
    a: await createOrganizationOn(stage)('First Organisation', membersOf('a')),
    b: await createOrganizationOn(stage)('Second Organisation', membersOf('b')),
  }
  for (const [name, person] of signedUp) {
    const { a, b }: CastEntry = CAST[name]
    await workInOn(stage)(person, a ? organizations.a : b ? organizations.b : undefined)
  }
  const people = new Proxy({} as Record<PersonName, ScenePerson>, {
    get: (_, name) => {
      const person = signedUp.get(name as PersonName)
      if (person === undefined && typeof name === 'string' && name in CAST) {
        throw new Error(`startTenantApp: ${name} was left out of \`people\``)
      }
      return person
    },
  })
  return { organizations, people }
}

// --- The behaviour under test ------------------------------------------------

const keyContext = async (stage: Stage, key: string, id: string): Promise<SceneKey> => {
  const whose = `key ${id}`
  await openContext(stage, whose, { key })
  return {
    key,
    id,
    get request() {
      return contextOf(stage, whose)
    },
  }
}

/**
 * Stop when a key came back without a limit it was asked for. Whether a key KEEPS to a
 * limit it shows is for the spec to assert.
 */
const confirmLimits = async (
  person: ScenePerson,
  keyId: string,
  asked: Values | undefined
): Promise<void> => {
  const limits = Object.entries(asked ?? {}).filter(([, value]) => value !== undefined)
  if (limits.length === 0) return
  const { scope = {} } = await succeeded<{ readonly scope?: Values }>(
    'GET /api/auth/api-key/get',
    await person.request.get(`/api/auth/api-key/get?id=${encodeURIComponent(keyId)}`)
  )
  const dropped = limits.filter(([name]) => scope[name] === undefined).map(([name]) => name)
  if (dropped.length > 0) {
    throw missingEnginePiece(`a key's limit by ${dropped.join(' and ')}`)
  }
}

const CLI_CLIENT_ID = 'sovrium-cli'

const signInFromBinaryOn =
  (stage: Stage): TenantBehaviour['signInFromBinary'] =>
  async (person, choice = {}) => {
    const program = contextOf(stage, VISITOR)
    const { device_code, user_code } = await succeeded<Record<'device_code' | 'user_code', string>>(
      'POST /api/auth/device/code',
      await program.post('/api/auth/device/code', {
        data: {
          client_id: CLI_CLIENT_ID,
          ...(choice.scope === undefined ? {} : { key_scope: choice.scope }),
        },
      })
    )
    // Reading the code is what makes it hers to decide.
    await succeeded(
      'GET /api/auth/device',
      await person.request.get(`/api/auth/device?user_code=${encodeURIComponent(user_code)}`)
    )
    await succeeded(
      'POST /api/auth/device/approve',
      await person.request.post('/api/auth/device/approve', {
        data: {
          userCode: user_code,
          ...(choice.organization === undefined ? {} : { organization: choice.organization.id }),
        },
      })
    )
    const issued = await succeeded<{ readonly key: string; readonly keyId: string }>(
      'POST /api/auth/device/api-key',
      await program.post('/api/auth/device/api-key', {
        data: { device_code, client_id: CLI_CLIENT_ID },
      })
    )
    await confirmLimits(person, issued.keyId, {
      ...choice.scope,
      organization: choice.organization?.id,
    })
    return keyContext(stage, issued.key, issued.keyId)
  }

const eraseOn =
  (stage: Stage): TenantBehaviour['erase'] =>
  async ({ id }) => {
    const { exitCode, stdout, stderr } = await captureCliCommand(
      'organizations',
      ['erase', id, '--yes'],
      {
        env: {
          APP_SCHEMA: JSON.stringify(stage.now.app),
          ...installEnvOf(stage.now.server),
        },
      }
    )
    if (exitCode !== 0) {
      throw new Error(
        `sovrium organizations erase exited ${exitCode}: ${(stderr || stdout).slice(0, 300)}. ` +
          'The command is part of tenant mode (ADR-185).'
      )
    }
  }

const behaviourOf = (stage: Stage): TenantBehaviour => ({
  openOrganization: async (person, input) => {
    const { organization } = await succeeded<{ readonly organization: SceneOrganization }>(
      'POST /api/organizations',
      await person.request.post('/api/organizations', { data: input })
    )
    return { id: organization.id, name: organization.name }
  },
  chooseOrganization: async (person, { id }) => {
    await succeeded(
      'POST /api/organizations/active',
      await person.request.post('/api/organizations/active', { data: { organization: id } })
    )
  },
  invite: async (owner, { id }, invitation) => {
    const path = `/api/organizations/${id}/invitations`
    const answer = await owner.request.post(path, { data: invitation })
    return (await succeeded<{ readonly id: string }>(`POST ${path}`, answer)).id
  },
  accept: async (person, invitationId) => {
    const path = `/api/organizations/invitations/${invitationId}/accept`
    await succeeded(`POST ${path}`, await person.request.post(path))
  },
  mintKey: async (person, scope) => {
    const { key, id } = await succeeded<{ readonly key: string; readonly id: string }>(
      'POST /api/auth/api-key/create',
      await person.request.post('/api/auth/api-key/create', {
        data: { name: 'Scene key', ...(scope === undefined ? {} : { scope }) },
      })
    )
    await confirmLimits(person, id, scope)
    return keyContext(stage, key, id)
  },
  signInFromBinary: signInFromBinaryOn(stage),
  close: async (owner, { id, name }) => {
    const path = `/api/organizations/${id}/close`
    const answer = await owner.request.post(path, { data: { name } })
    return (await succeeded<{ readonly closedAt: string }>(`POST ${path}`, answer)).closedAt
  },
  erase: eraseOn(stage),
})

// --- The scene ---------------------------------------------------------------

const restartOn =
  (stage: Stage): TenantScene['restart'] =>
  async (change = {}) => {
    const { tools, options, now, contexts } = stage
    const app = change.app ?? now.app
    const server = await tools.startServer(app, {
      ...options,
      // Fresh for the scene's first boot alone: a restart keeps what the scene holds.
      freshDatabase: false,
      stopPreviousFirst: true,
      ...(change.env === undefined ? {} : { env: { ...options.env, ...change.env } }),
    })
    Object.assign(now, { app, server })
    // The new server has a new address: each context moves there with its cookies.
    for (const [whose, { context, key }] of [...contexts]) {
      const cookies = await context.storageState()
      await openContext(stage, whose, { cookies, ...(key === undefined ? {} : { key }) })
      await context.dispose()
    }
  }

/** Boot the app and set the scene described at the top of this file. */
export const startTenantScene = async (
  app: AppEncoded,
  { people: names, ...options }: TenantAppOptions,
  tools: TenantSceneTools
): Promise<TenantScene> => {
  if (app.auth?.organizations === undefined) {
    throw new Error('startTenantApp: the app declares no auth.organizations')
  }
  const server = await tools.startServer(app, options)
  const stage: Stage = {
    tools,
    // The engine the server above started on, so the scene's rows are written in its words.
    dialect: options.databaseEngine ?? defaultDialect(),
    options,
    now: { app, server },
    contexts: new Map(),
  }
  tools.cleanups.push(async () => {
    await Promise.all([...stage.contexts.values()].map(({ context }) => context.dispose()))
  })
  await openContext(stage, VISITOR)
  const { organizations, people } = await castPeople(
    stage,
    names ?? (Object.keys(CAST) as PersonName[])
  )
  const { mailpit, page } = tools

  return {
    dialect: stage.dialect,
    get server() {
      return stage.now.server
    },
    organizations,
    people,
    get visitor() {
      return contextOf(stage, VISITOR)
    },
    addPerson: addPersonOn(stage),
    signInAgain: signInAgainOn(stage),
    createOrganization: createOrganizationOn(stage),
    addMember: addMemberOn(stage),
    workIn: workInOn(stage),
    worksIn: async ({ userId }) => {
      const { rows } = await run(
        stage,
        selectRows(stage.dialect, 'auth.session', { user_id: userId })
      )
      const active = new Set(rows.map((row) => row['active_organization_id'] ?? undefined))
      if (active.size > 1) throw new Error('worksIn: her sessions name different organisations')
      return [...active][0] as string | undefined
    },
    seedRecord: seedRecordOn(stage),
    seedMarkers: async (tables) => {
      const seeded: Record<string, Record<OrganizationKey, SeededRecord>> = {}
      for (const [table, { field, values }] of Object.entries<MarkedTable>(tables)) {
        const one = async (key: OrganizationKey): Promise<SeededRecord> => {
          const marker = markerOf(key, table)
          const row = { ...values, [field]: marker }
          return { id: await seedRecordOn(stage)(table, row, organizations[key]), marker }
        }
        seeded[table] = { a: await one('a'), b: await one('b') }
      }
      return seeded as never
    },
    rows: async (table, where) => (await run(stage, selectRows(stage.dialect, table, where))).rows,
    countRowsOf: countRowsOn(stage),
    closingTable: () => closingTable(stage),
    moveClosingDateBack: moveClosingDateBackOn(stage),
    restart: restartOn(stage),
    showPageAs: async (person) => {
      await page.context().clearCookies()
      if (person === undefined) return
      await page.context().addCookies((await person.request.storageState()).cookies)
    },
    address: (label) => mailpit.email(label.toLowerCase()),
    waitForMail: (to, matches = () => true) =>
      mailpit.waitForEmail(
        (email) => email.To.some(({ Address }) => Address === to) && matches(email)
      ),
    underTest: behaviourOf(stage),
  }
}
