/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The census of the acts that decide who enters the app and with what powers:
 * opening an account, giving a role, banning, changing a group, granting a
 * record, inviting, answering an access request, registering an application.
 *
 * `auth.passkeys.requireForAdmin` asks an administrator's passkey session for
 * each. Every file that names one of these acts is listed below with what
 * judges the caller there; a file that starts naming one fails here until it is
 * listed. A `judged` entry names the code that asks for the passkey session,
 * and the census checks that code is still there.
 *
 * The auth library's own endpoints (`/api/auth/admin/*`,
 * `/api/auth/organization/*`) name no act of ours: the guard in front of each
 * is listed at the end.
 */

import { join } from 'node:path'
import { Glob } from 'bun'
import { describe, expect, test } from 'bun:test'

const SRC = join(import.meta.dir, '../../..')

/** The use-cases and ports through which an account, a role, a grant or an invitation is written. */
const ACTS = [
  'AccountProvisioner',
  'ConfigAccountProvisioner',
  'InvitationIssuer',
  'InviteLinkRepository',
  'OAuthClientRegistrar',
  'UserAccessRepository',
  'assignRoleUnderLastAdminRail',
  'banUnderLastAdminRail',
  'bootstrapAdmin',
  'changeUserAccessGrant',
  'changeUserGroups',
  'claimBootstrapToken',
  'createAdminAccount',
  'createInviteLink',
  'createSeedUnclaimedAccounts',
  'decideAccessRequest',
  'decideAccessRequestByLink',
  'inviteUser',
  'issueAdminInvitation',
  'issueSeedInvitations',
  'mintFirstAccountToken',
  'mintUserAccessGrant',
  'resendInvitation',
  'revokeInvitation',
  'revokeInviteLink',
  'revokeUserAccessGrant',
  'runAgentAction',
  'settleAccessRequest',
  'updateUserRole',
] as const

/** The caller is judged by `by`, in the file `at` (the file itself when absent). */
interface Judged {
  readonly by: string
  readonly at?: string
}

const AGENT_STEP = {
  by: 'isAdministratorActRefused',
  at: 'application/use-cases/agents/agent-call-gates.ts',
} as const satisfies Judged

/** The entrances a person takes, and what asks her for her passkey session. */
const JUDGED: Readonly<Record<string, Judged>> = {
  'application/use-cases/agents/agent-approval-decision-stream.ts': AGENT_STEP,
  'application/use-cases/auth/access-request-decision.ts': {
    by: 'adminPlaneAdmits',
    at: 'domain/models/app/auth/access-requests-service.ts',
  },
  'application/use-cases/auth/invite-link-programs.ts': { by: 'adminPlaneAdmits' },
  'presentation/api/admin/user-groups-routes.ts': {
    by: 'adminPlaneNeedsPasskey',
    at: 'presentation/api/middleware/auth.ts',
  },
  // The execute endpoint runs nothing itself: what it holds runs once approved.
  'presentation/api/agents/approval-routes.ts': {
    by: 'isApprovalForSomeoneElse',
    at: 'presentation/api/agents/approval-decision.ts',
  },
  'presentation/api/auth/access-request-routes.ts': {
    by: 'administersAccessRequests',
    at: 'application/use-cases/auth/access-request-decision.ts',
  },
  'presentation/api/auth/admin-invitation-lifecycle-routes.ts': { by: 'requireAdminCaller' },
  'presentation/api/auth/admin-invitation-routes.ts': { by: 'requireInviteCaller' },
  'presentation/api/auth/invite-link-routes.ts': {
    by: 'adminPlaneAdmits',
    at: 'application/use-cases/auth/invite-link-programs.ts',
  },
  'presentation/api/tables/user-access-handlers.ts': { by: 'callerAdministers' },
  'presentation/api/tables/user-access-record-handlers.ts': { by: 'gateUserAccessAdmin' },
}

/** The files where no session of an administrator is acting, each with why. */
const NO_SESSION: Readonly<Record<string, string>> = {
  'application/use-cases/auth/access-request-settle.ts': 'the act itself, called once decided',
  'application/use-cases/auth/admin-invitation.ts': 'the act itself',
  'application/use-cases/auth/bootstrap-admin.ts': 'the first account, from the environment',
  'application/use-cases/auth/bootstrap-token.ts': 'the first account, from the printed token',
  'application/use-cases/auth/invitation-issuance.ts': 'the act itself',
  'application/use-cases/auth/invitation-withdrawal.ts': 'closes an account nobody took up',
  'application/use-cases/auth/invite-link-acceptance.ts': 'the invited person accepts',
  'application/use-cases/auth/invite-link-redeem.ts': 'the invited person opens a link made before',
  'application/use-cases/auth/reset-account-password.ts': 'the command line',
  'application/use-cases/automations/action-handlers/auth-grants.ts': 'an automation: its author’s',
  'application/use-cases/automations/action-handlers/auth-groups.ts': 'an automation: its author’s',
  'application/use-cases/automations/action-handlers/auth-invite-user.ts':
    'an automation: its author’s',
  'application/use-cases/automations/action-handlers/auth-oauth-client.ts':
    'an automation: its author’s',
  'application/use-cases/automations/action-handlers/auth.ts': 'an automation: its author’s',
  'application/use-cases/server/boot-bootstrap.ts': 'the first account, at boot',
  'application/use-cases/tables/list-readable-grants.ts': 'reads grants',
  'application/use-cases/tables/user-access-grants.ts': 'the act itself',
  'cli/commands/seed/grants.ts': 'the command line',
  'index.ts': 'the command line',
  'infrastructure/server/auth-hook-policies.ts': 'puts back a role the last-admin rule refused',
  'infrastructure/server/build-domain-app.ts': 'the first account, at boot',
  'presentation/api/auth/access-request-email-routes.ts':
    'the link mailed to one approver: its own proof, and no session',
  'presentation/api/server/bootstrap-routes.ts': 'the first account, before anybody can sign in',
}

/** Where a decision on a call an agent holds is judged and written down. */
const DECISION = 'presentation/api/agents/approval-decision.ts'

/** The guards in front of the auth library's own endpoints. */
const LIBRARY_DOORS: readonly Required<Judged>[] = [
  { by: 'admitsToAdminApi', at: 'presentation/api/auth/auth-middleware.ts' },
  { by: 'adminPlaneAdmits', at: 'infrastructure/auth/better-auth/organization-admin-guard.ts' },
  {
    by: 'administratorHeldForPasskey',
    at: 'infrastructure/auth/better-auth/plugins/oauth-server.ts',
  },
]

/** Where an act may be named without being taken: its port, its adapter, a generated table, a layer. */
const NOT_AN_ENTRANCE =
  /^(application\/ports|domain|docs|library|infrastructure\/(assets|database|layers))\/|-live\.ts$|\.(test|generated)\.ts$/

const codeOf = async (file: string): Promise<string> =>
  (await Bun.file(join(SRC, file)).text())
    .replaceAll(/^\s*\/\*[\s\S]*?\*\//gm, '')
    .replaceAll(/^\s*\/\/.*$/gm, '')

/** The names a file imports as values, from any module, `await import()` included. */
const importedValues = (code: string): readonly string[] =>
  [
    ...code.matchAll(/^import\s+(?!type\b)[^;'"]*?\{([^}]*)\}\s*from/gm),
    ...code.matchAll(/\{([^{}]*)\}\s*=\s*await\s+import\(/g),
  ].flatMap((found) =>
    found[1]!
      .split(',')
      .map((name) => name.trim())
      .filter((name) => name !== '' && !name.startsWith('type '))
      .map((name) => name.split(/\s+as\s+|\s*:\s*/)[0]!)
  )

const ACT_NAMES: ReadonlySet<string> = new Set(ACTS)

const namesAnAct = async (file: string): Promise<boolean> =>
  importedValues(await codeOf(file)).some((name) => ACT_NAMES.has(name))

const entrances = async (): Promise<readonly string[]> => {
  const files = [...new Glob('**/*.{ts,tsx}').scanSync(SRC)].filter(
    (file) => !NOT_AN_ENTRANCE.test(file)
  )
  // A floor: a scan that lost the tree would find nothing to classify, and pass.
  expect(files.length).toBeGreaterThan(1000)
  const named = await Promise.all(files.map(namesAnAct))
  return files.filter((_, index) => named[index]).toSorted()
}

/** The files under `src/` that call `name`, those that are no entrance left out. */
const calling = async (name: string): Promise<readonly string[]> => {
  const files = [...new Glob('**/*.{ts,tsx}').scanSync(SRC)].filter(
    (file) => !NOT_AN_ENTRANCE.test(file)
  )
  const calls = await Promise.all(
    files.map(async (file) => (await codeOf(file)).includes(`${name}(`))
  )
  return files.filter((_, index) => calls[index]).toSorted()
}

describe('the acts that decide who enters the app', () => {
  test('every file that takes one is listed with what judges its caller', async () => {
    const listed = [...Object.keys(JUDGED), ...Object.keys(NO_SESSION)]
    expect(new Set(listed).size).toBe(listed.length)
    expect(await entrances()).toEqual(listed.toSorted())
  })

  test('the code named as the judge is still where the census says', async () => {
    const judges = [
      ...Object.entries(JUDGED).map(([file, { by, at }]) => ({ by, at: at ?? file })),
      ...LIBRARY_DOORS,
    ]
    const missing = await Promise.all(
      judges.map(async ({ by, at }) =>
        (await codeOf(at)).includes(`${by}(`) ? [] : [`${by} ${at}`]
      )
    )
    expect(missing.flat()).toEqual([])
  })

  test('every entrance that records a decision on a held call judges who approves it first', async () => {
    // One function writes a decision down; whoever calls it asked `refusesApproval`.
    expect(await calling('decideApproval')).toEqual([DECISION])
    const recording = await calling('recordApprovalOutcome')
    expect(recording).toEqual([DECISION, 'presentation/api/agents/chat-approval-routes.ts'])
    const judging = await calling('refusesApproval')
    expect(recording.filter((file) => !judging.includes(file))).toEqual([])
  })
})
