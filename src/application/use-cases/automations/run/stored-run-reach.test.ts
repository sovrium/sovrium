/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import {
  OrganizationDatabaseError,
  OrganizationRepository,
} from '@/application/ports/repositories/auth/organization-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import {
  firstStarterOf,
  inReachOfRunFor,
  inReachRunIdStartedIn,
  reachRunStartedIn,
  underItsStart,
} from './stored-run-reach'
import type { App } from '@/domain/models/app'

const app = {
  name: 'web-host',
  auth: { organizations: {} },
  tables: [{ name: 'projects' }],
} as unknown as App
/** The same, asking its administrators for a passkey. */
const asking = {
  ...app,
  auth: { organizations: {}, passkeys: { requireForAdmin: true } },
} as unknown as App
const plain = { name: 'web-host', tables: [{ name: 'projects' }] } as unknown as App

const BY_NOBODY = { startedByHand: false, triggeredByUserId: null }
const byHand = (userId: string) => ({ startedByHand: true, triggeredByUserId: userId })

/** A retry by Nadia of a run `first` had started by hand. */
const retryOf = (first: string) => ({
  startedByHand: false,
  triggeredByUserId: 'nadia',
  triggerData: { firstStartedBy: first },
})

/** Feldspar is open, with Lea in it; Basalt has closed; Nadia is staff. */
const stores = (options: { readonly failing?: boolean } = {}) => ({
  organizations: {
    exists: (id: string) =>
      options.failing === true
        ? Effect.fail(new OrganizationDatabaseError({ cause: 'down' }))
        : Effect.succeed(id === 'org-feldspar'),
    findMembership: (userId: string, id: string) =>
      Effect.succeed(
        userId === 'lea' && id === 'org-feldspar'
          ? { id, name: 'Feldspar', role: 'owner' }
          : undefined
      ),
  } as unknown as OrganizationRepository['Service'],
  auth: {
    getUserRole: (userId: string) => Effect.succeed(userId === 'nadia' ? 'admin' : 'member'),
  } as unknown as AuthRepository['Service'],
  runs: {
    findById: (id: string) =>
      Effect.succeed(
        id === 'hers'
          ? { ...byHand('lea'), organizationId: 'org-feldspar' }
          : id === 'job'
            ? BY_NOBODY
            : id === 'closed'
              ? { ...byHand('lea'), organizationId: 'org-basalt' }
              : undefined
      ),
  } as unknown as AutomationRunRepository['Service'],
})

/** What a run stored so reaches in the app asking for a passkey. */
const kindOf = async (start: Parameters<typeof reachRunStartedIn>[1]) =>
  (await run(reachRunStartedIn(asking, start))).kind

const run = <A, E>(
  program: Effect.Effect<A, E, AuthRepository | AutomationRunRepository | OrganizationRepository>,
  { auth, organizations, runs }: ReturnType<typeof stores> = stores()
): Promise<A> =>
  Effect.runPromise(
    program.pipe(
      Effect.provideService(AuthRepository, auth),
      Effect.provideService(OrganizationRepository, organizations),
      Effect.provideService(AutomationRunRepository, runs)
    )
  )

describe('reachRunStartedIn', () => {
  test('a run nobody started by hand goes on in the organisation its row names', async () => {
    const reach = await run(
      reachRunStartedIn(app, { ...BY_NOBODY, organizationId: 'org-feldspar' })
    )
    expect(reach).toMatchObject({
      kind: 'one',
      organizationId: 'org-feldspar',
      holder: undefined,
    })
  })

  test('a run started by hand goes on as what its starter is there now', async () => {
    const reach = await run(
      reachRunStartedIn(app, { ...byHand('lea'), organizationId: 'org-feldspar' })
    )
    expect(reach).toMatchObject({ kind: 'one', holder: { userId: 'lea', role: 'owner' } })
  })

  test('reaches nothing once its starter left, once it closed, or when it cannot be read', async () => {
    const left = { ...byHand('omar'), organizationId: 'org-feldspar' }
    expect((await run(reachRunStartedIn(app, left))).kind).toBe('none')
    const closed = { ...BY_NOBODY, organizationId: 'org-basalt' }
    expect((await run(reachRunStartedIn(app, closed))).kind).toBe('none')
    const open = { ...BY_NOBODY, organizationId: 'org-feldspar' }
    const unread = await run(reachRunStartedIn(app, open), stores({ failing: true }))
    expect(unread.kind).toBe('none')
  })

  test('a run of no organisation reads as staff only when staff started it', async () => {
    expect((await run(reachRunStartedIn(app, byHand('nadia')))).kind).toBe('staff')
    expect((await run(reachRunStartedIn(app, byHand('lea')))).kind).toBe('none')
    expect((await run(reachRunStartedIn(app, BY_NOBODY))).kind).toBe('none')
  })

  test('a retry of a run of no organisation reads as staff while its first starter is staff', async () => {
    expect((await run(reachRunStartedIn(app, retryOf('nadia')))).kind).toBe('staff')
    expect((await run(reachRunStartedIn(app, retryOf('lea')))).kind).toBe('none')
    const inside = { ...retryOf('nadia'), organizationId: 'org-feldspar' }
    expect(await run(reachRunStartedIn(app, inside))).toMatchObject({
      kind: 'one',
      holder: undefined,
    })
  })

  test('where the app asks staff for a passkey, only a run started as staff reads as staff', async () => {
    const asStaff = { triggerData: { startedAsStaff: true } }
    expect(await kindOf(byHand('nadia'))).toBe('none')
    expect(await kindOf({ ...byHand('nadia'), ...asStaff })).toBe('staff')
    expect(await kindOf({ ...byHand('lea'), ...asStaff })).toBe('none')
    expect(await kindOf(retryOf('nadia'))).toBe('none')
    const { triggerData } = retryOf('nadia')
    const handedOn = { ...triggerData, ...asStaff.triggerData }
    expect(await kindOf({ ...BY_NOBODY, triggerData: handedOn })).toBe('staff')
  })

  test('a run the operator began is still his, whoever takes it up, and reaches no record', async () => {
    const byOperator = { triggerData: { startedByOperator: true } }
    for (const taken of [BY_NOBODY, { ...BY_NOBODY, triggeredByUserId: 'nadia' }]) {
      expect(await run(reachRunStartedIn(app, { ...taken, ...byOperator }))).toMatchObject({
        kind: 'none',
        byOperator: true,
      })
    }
    const inside = { ...BY_NOBODY, ...byOperator, organizationId: 'org-feldspar' }
    expect((await run(reachRunStartedIn(app, inside))).kind).toBe('one')
    expect(await run(reachRunStartedIn(plain, { ...BY_NOBODY, ...byOperator }))).toEqual({
      kind: 'neutral',
    })
  })

  test('an app serving no organisation reads nothing to decide it', async () => {
    const untouched = {} as unknown as ReturnType<typeof stores>
    const reach = await run(
      reachRunStartedIn(plain, byHand('lea')) as never,
      { auth: untouched, organizations: untouched, runs: untouched } as never
    )
    expect(reach).toMatchObject({ kind: 'neutral' })
  })
})

describe('underItsStart', () => {
  test('nothing given with a retry says how the first run started', () => {
    const forged = {
      body: { month: 'May' },
      startedByOperator: true,
      startedAsStaff: true,
      firstStartedBy: 'nadia',
      inOrganization: 'org-feldspar',
    } as const
    expect(underItsStart(app, byHand('lea'), forged)).toEqual({
      body: { month: 'May' },
      firstStartedBy: 'lea',
    })
    expect(underItsStart(app, BY_NOBODY, forged)).toEqual({ body: { month: 'May' } })
  })
})

describe('firstStarterOf', () => {
  test('is whoever started it by hand, else the starter a retry was handed', () => {
    const handedOn = { triggerData: { firstStartedBy: 'nadia' } }
    expect(firstStarterOf(byHand('lea'))).toBe('lea')
    expect(firstStarterOf({ ...byHand('lea'), ...handedOn })).toBe('lea')
    expect(firstStarterOf({ ...BY_NOBODY, triggeredByUserId: 'omar', ...handedOn })).toBe('nadia')
  })

  test('is nobody for a run no person started, whoever its row names', () => {
    expect(firstStarterOf({ ...BY_NOBODY, triggeredByUserId: 'omar' })).toBeNull()
    expect(firstStarterOf({ ...BY_NOBODY, triggerData: null })).toBeNull()
    expect(firstStarterOf({ ...BY_NOBODY, triggerData: { firstStartedBy: 7 } })).toBeNull()
  })
})

describe('a run known by its id', () => {
  const kindOf = Effect.map(OrganizationBoundary, (reach) => reach.kind)

  test('is taken up where it started, and nowhere when there is none', async () => {
    expect(await run(kindOf.pipe(inReachRunIdStartedIn(app, 'hers')))).toBe('one')
    expect(await run(kindOf.pipe(inReachRunIdStartedIn(app, 'missing')))).toBe('none')
  })

  test('still names an organisation that closed, where it is then ended, but opens it to nobody', async () => {
    const named = Effect.map(OrganizationBoundary, (reach) => reach)
    expect(await run(named.pipe(inReachRunIdStartedIn(app, 'closed')))).toMatchObject({
      kind: 'one',
      organizationId: 'org-basalt',
      holder: undefined,
    })
    expect(await run(kindOf.pipe(inReachOfRunFor(app, 'closed', 'lea')))).toBe('none')
    expect(await run(kindOf.pipe(inReachOfRunFor(app, 'closed', 'nadia')))).toBe('none')
  })

  test('is reached from outside by the people of its organisation and by staff, a job by staff', async () => {
    expect(await run(kindOf.pipe(inReachOfRunFor(app, 'hers', 'lea')))).toBe('one')
    expect(await run(kindOf.pipe(inReachOfRunFor(app, 'hers', 'omar')))).toBe('none')
    expect(await run(kindOf.pipe(inReachOfRunFor(app, 'hers', 'nadia')))).toBe('staff')
    expect(await run(kindOf.pipe(inReachOfRunFor(app, 'job', 'nadia')))).toBe('staff')
    expect(await run(kindOf.pipe(inReachOfRunFor(app, 'job', 'lea')))).toBe('none')
  })
})
