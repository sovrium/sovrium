/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The reviewed reasons, and the review itself, of every prefix registered with
 * the session reader and no gate. How such a prefix is found, and what the scan
 * cannot see, is told in `self-gated-prefix-scan.ts`.
 */

import { runCanaries, type Canary } from './drift/canaries'
import { assertFloors } from './drift/floors'
import { findSessionWrites, scanSessionReaders } from './self-gated-prefix-scan'
import { parseModule } from './ts-ast-reader'
import type ts from 'typescript'

/**
 * Prefixes registered with the session reader and NO gate, each with where its
 * decision is taken instead.
 *
 * The key is the path literal, or the source text of the expression naming it.
 * The reason is what a reviewer holds against the handler: say which function
 * refuses and what it answers, or why the answer is anybody's to read. A row
 * lives as long as its registration: a prefix that gained a gate, or is
 * registered no more, fails the check until its row goes.
 */
export const SELF_GATED_PREFIXES: ReadonlyMap<string, string> = new Map([
  // Session, account and organisation
  [
    '/api/account/*',
    "every self-service handler answers 401 without a session and reads the caller's own rows; an administrator's list answers 404 to anyone else (`requireAdminCaller`, account-lists-routes.ts); `purge-due` and `retention-due` have no caller and answer 404 without the scheduler token (`isInternalSchedulerRequest`)",
  ],
  [
    '/api/session/active-scope/:tableSlug',
    "all three handlers answer 401 without a session, then 404 for a table the app scopes nobody by or a record outside the caller's assignments (`validateActiveAssignment`)",
  ],
  [
    '/api/organizations',
    "`requirePerson` (organization-caller.ts) answers 401 without a session and 404 to an API key; the list holds the caller's own memberships",
  ],
  [
    '/api/organizations/*',
    "`requirePerson` answers 401, and each use-case 404 to a caller who is not a member with the right; accepting an invitation needs the addressee's session or the token of her message (`acceptOrganizationInvitation`)",
  ],
  [
    '/api/auth/api-key/create',
    'Better Auth answers it and refuses a caller without a session with 401; the session is attached here only for the organisation the page was drawn in, and `api-key-scope.ts` answers 404 for one that is not hers',
  ],
  [
    'ORGANIZATION_INVITATION_PAGE',
    'a page opened from a message, by somebody who may have no account yet: `openOrganizationInvitation` shows the invitation to the holder of its signed token, and one same `unavailable` page to anyone else',
  ],
  [
    'DEVICE_APPROVAL_PAGE',
    'a page, so it sends a visitor to sign in instead of answering 401 (`accountAtPage`, then `askToSignIn`); a code another account holds reads as gone',
  ],
  // Records and what is read from them
  [
    '/api/reads',
    "it answers no data itself: each entry is sent through the app as its own GET, with the caller's headers and session (`callerReadDispatch`), so the gate of that route decides, and only the paths of `isBatchableReadPath` are sent",
  ],
  [
    '/api/read-models/*',
    'the read grants of the tables it names decide (`ladder`, run-query-read-model.ts and run-code-read-model.ts): a visitor needs every one of them open to everyone, and a refusal is the 404 of an unknown name',
  ],
  [
    '/api/view-state/*',
    "`callerAndKey` (view-state-routes.ts) answers 401 without a session, and every row is kept under the caller's own id",
  ],
  [
    '/api/search/records',
    "a public table's search box works signed out: each table is scanned only if the caller's own read grant opens it (`endpointTableOpen`, record-search-scope.ts), and a closed one reads as no match",
  ],
  [
    '/api/command-search',
    "the public documentation search runs through it signed out: `resolveRecordScope` (search/routes.ts) then leaves records out and only pages open to a visitor are searched; a signed-in caller's records go through her read plan",
  ],
  ['/api/favorites', "each handler answers 401 without a session and reads the caller's own rows"],
  ['/api/recent', "each handler answers 401 without a session and reads the caller's own rows"],
  [
    '/api/users/*',
    '`handleDirectory` answers 401 without a session, then 404 to an account with no field or page that needs the directory',
  ],
  [
    '/api/realtime/presence',
    '`presence-handlers.ts` answers 401 without a session, then 404 for a page the caller may not open (`admitPresence`)',
  ],
  [
    '/api/realtime/connection',
    "`handleAppConnection` answers 401 to a visitor and to a guest account; what it then sends is judged by the caller's read plan",
  ],
  [
    '/api/notifications',
    "`callerOf` (notification-routes.ts) finds no visitor and no guest: 401; the rows are the caller's own",
  ],
  ['/api/notifications/*', "as above for every route; another person's notification answers 404"],
  // Files
  [
    '/api/buckets/*',
    "a public bucket's file, or one the operator marks public, is served signed out, but a file a feature of the engine keeps follows that feature (`engineFileOpensTo`: 404); any other download needs the bucket's `download` grant, a session when it declares none (`canAct`: 404), then its file condition (`judgeStoredBucketFile`: 404); the listing answers 404 without a session or that grant (`createHandleListBucketFiles`) and holds only the files the condition admits, none a feature keeps; an upload or a delete without its grant answers 401 to a visitor and 404 to anyone else (`denyWrite`, `deleteRefusal`), and 404 for a file the caller may not replace or remove (`uploadAdmittedByFileRule`, `judgeStoredBucketFile`, `refuseUnlessOwnerOrAdmin`); signing a link answers the same 401 or 404 (`refuseUnlessSignable`, `refuseLink`; a batch marks a file its condition refuses `not_found`, `linkAdmittedByFileRule`), and a signed link is its own proof, 403 once its token does not verify or has expired (`verifiedDownloadBinding`, `verifySignedUpload`)",
  ],
  // Forms, signatures and connections
  [
    '/forms/*',
    "a public form is filled in signed out: each form's `access` decides (`evaluateFormAccessForRequest`, then `denyFormAccess`: 401, or 404 for a role, a lock or a draft); its results need the declared audience, and an answer, a result or a booking opened by link needs the link's token",
  ],
  [
    '/api/forms/*',
    "the same gate as the form's page, for each step, draft, check and submission; `autosave` also needs a session, and editing or moving an answer the token of its link (404)",
  ],
  ['form.path', "the form's own address: the gate of `/forms/*`"],
  [
    '`${form.path}/results`',
    "`audienceAdmits` (form-results-handler.ts), after the form's gate: 404 outside the declared audience",
  ],
  [
    '`${form.path}/result/*`',
    "a respondent has no account: the form's gate, then the token of her link (`readQuizResultProgram`), else 404",
  ],
  [
    '/api/signatures/*',
    "a signer has no account: the document, the code, signing and declining need her sealed signing session (`signingSessionOf`), a delivery its token; a request's status needs a session that opens its record (`signatureRequestTheReaderOpens`), and evidence, export and erasure an administrator (`requireAdminTier`, `requireAdminEditor`); every refusal is a 404",
  ],
  [
    '/api/connections/*',
    "a credential request's link is opened by somebody with no account, on its secret (`usableLink`); every other handler answers 401 or 404 without a session (`requireSession`), and a connection of the whole app 404 to a caller without the power (`gateAppScope`)",
  ],
  // Automations and analytics
  [
    '/api/automations/*',
    'a webhook is judged by the `auth` its trigger declares and is open when it declares none (`runWebhookAuth`, `sessionWebhookRefuses`); mail routes need their token; a button needs a page the caller may open (`admitPageAction`) and a manual start its role (`mayRunManualAutomation`), else 404; runs and approvals answer 401 without a session (`withSession`)',
  ],
  [
    '/fn/*',
    'a function endpoint is judged by the `auth` it must declare (`admitCaller`, function-endpoint-handler.ts): one declaring none is a 404, and only `public` admits a visitor',
  ],
  [
    '/api/analytics/targets',
    'its handler answers 404 without a session and to a caller who is not an administrator; a gate here would answer 401 first and confirm the endpoint',
  ],
  // Agents and AI
  [
    '/api/agents',
    '`checkAgentListPermission` answers 404 without a session, and the list holds only the agents the caller may start',
  ],
  [
    '/api/agents/*',
    "the agent's declared `permissions.trigger` decides on every route (`checkTriggerPermission`, `checkApprovalsPermission`: 404), and one declaring none needs a session; `trigger: all` is a public agent by its author's choice. An embedded agent's turn reads no session and answers a declared `embed` on a named site only",
  ],
  [
    '/api/ai/agents/*',
    'the same grant (`judgeAgentTriggers`, `checkTriggerPermission`: 404) for the knowledge configuration, the chat and the recall, which also answers 401 without a session',
  ],
  [
    '/api/ai/rag/rebuild',
    '`authorizeRebuild` answers 401 without a session and 404 to a caller who is not an administrator, two answers the handler keeps apart',
  ],
  [
    '/api/ai/rag/search',
    "`requireSearchSession` answers 401 without a session in an app that declares `auth`; it stays in the handler because an app without `auth` is searched as a visitor, and each hit then passes the caller's table read gate",
  ],
  [
    '/api/ai/chat/approvals/*',
    '`handleChatApproval` answers 404 without a session, and to anyone but the person whose turn is held (`holdsChatTurn`)',
  ],
  [
    '/api/ai/chat/elicitations/*',
    '`handleChatElicitation` answers 404 without a session, and to anyone but the person who was asked (`findChatElicitation`)',
  ],
  [
    '/api/ai/chat/attachments',
    '`gateUpload` answers 404 without a session, before the body is read',
  ],
  [
    '/api/ai/chat/attachments/*',
    '`handleRead` (attachment-routes.ts) answers 404 without a session, and for a file the caller did not attach (`readChatAttachment`)',
  ],
  [
    '/api/ai/summaries',
    '`handleAiSummary` answers 401 to a visitor and to a guest account, then 404 for a view she may not read',
  ],
  [
    '/api/ai/drafts',
    '`handleAiDrafts` answers 401 to a visitor and to a guest account, then 404 for a table she may not read or add to',
  ],
  [
    '/api/ai/transcriptions',
    "`gateCaller` (transcription-routes.ts) answers 404 without a session in an app that declares `auth`; it returns the caller's own words and stores nothing",
  ],
])

/**
 * Modules that put a session on the request context, each with whose it is.
 *
 * The scan follows `authMiddleware` by name, so a second function attaching a
 * session would register prefixes it does not read. Such a function has to
 * write the session somewhere: this is where that write is noticed.
 */
export const SESSION_WRITERS: ReadonlyMap<string, string> = new Map([
  [
    'src/presentation/api/middleware/auth.ts',
    'the session reader itself, and the guest principal its table gate admits a visitor as',
  ],
  [
    'src/presentation/api/runtime/batched-read-caller.ts',
    "called by the session reader alone: a batched read takes its batch's session",
  ],
  [
    'src/presentation/api/tables/routes.ts',
    'the guest principal of an app that declares no sign-in, where no session exists',
  ],
])

/** One parsed module: its repository-relative POSIX path and its source. */
export type SourceModule = readonly [file: string, sf: ts.SourceFile]

export interface PrefixReview {
  /** The failure report, or `undefined` when every prefix carries its reason. */
  readonly report: string | undefined
  /** What was read, for the check's green line. */
  readonly census: string
}

const section = (
  title: (count: number) => string,
  rows: readonly string[],
  advice: readonly string[]
): readonly string[] =>
  rows.length === 0
    ? []
    : [
        [
          title(rows.length),
          '',
          ...rows.map((row) => `    ${row}`),
          '',
          ...advice.map((line) => `  ${line}`),
        ].join('\n'),
      ]

const HERE = 'scripts/lib/self-gated-prefixes.ts'

/**
 * Hold the registrations of `modules` against the reviewed reasons. Pure: the
 * canaries and the floors are {@link reviewSelfGatedPrefixes}'s.
 */
export const comparePrefixes = (
  modules: readonly SourceModule[],
  reasons: ReadonlyMap<string, string>,
  writers: ReadonlyMap<string, string>
) => {
  const scans = modules.map(([file, sf]) => ({ file, ...scanSessionReaders(sf, file) }))
  const selfGated = scans.flatMap((scan) => scan.selfGated)
  const writes = modules.flatMap(([file, sf]) => findSessionWrites(sf, file))

  const found = new Set(selfGated.map(({ path }) => path))
  const writing = new Set(writes.map(({ file }) => file))
  const problems = [
    ...section(
      (count) =>
        `${count} registration(s) of the session reader with no gate and no reviewed reason`,
      selfGated
        .filter(({ path }) => !reasons.has(path))
        .map(({ file, line, path }) => `${file}:${line}  ${path}`),
      [
        '`authMiddleware` attaches a session; it does not require one. Fix by EITHER:',
        '  1. chaining `.use(<path>, requireAuth())` (or the gate that fits) beside it; or',
        `  2. adding the prefix to SELF_GATED_PREFIXES in ${HERE},`,
        '     naming the function that refuses and what it answers, or why the answer is',
        '     public. Read every handler under the prefix first: this check holds the',
        '     sentence, it cannot verify it.',
      ]
    ),
    ...section(
      (count) => `${count} SELF_GATED_PREFIXES row(s) naming no such registration`,
      [...reasons.keys()].filter((path) => !found.has(path)),
      [
        'The prefix gained a gate, was renamed or is gone. Its row would excuse the next',
        `registration of that path, unreviewed: remove it from ${HERE}.`,
      ]
    ),
    ...section(
      (count) => `${count} use(s) of the session reader this check cannot follow to a route`,
      scans.flatMap(({ unplaced }) =>
        unplaced.map(({ file, line, why }) => `${file}:${line}  ${why}`)
      ),
      [
        'Register it where it is written, `.use(<path>, authMiddleware(auth))`, so its',
        'prefix is read, or teach scripts/lib/self-gated-prefix-scan.ts the new shape.',
      ]
    ),
    ...section(
      (count) => `${count} write(s) of a request's session outside the reviewed modules`,
      writes
        .filter(({ file }) => !writers.has(file))
        .map(({ file, line, path }) => `${file}:${line}  ${path}`),
      [
        'The check follows `authMiddleware` by name; a session attached elsewhere belongs to',
        'prefixes it does not read. Attach it through `authMiddleware`, or, when no prefix is',
        `concerned, add the module to SESSION_WRITERS in ${HERE} with whose session it is.`,
      ]
    ),
    ...section(
      (count) => `${count} SESSION_WRITERS row(s) whose module writes no session`,
      [...writers.keys()].filter((file) => !writing.has(file)),
      [`Remove the row from ${HERE}.`]
    ),
  ]
  return {
    report: problems.length === 0 ? undefined : problems.join('\n\n'),
    prefixes: found.size,
    registrations: scans.reduce((total, scan) => total + scan.registrations, 0),
    files: scans.filter((scan) => scan.registrations > 0).length,
  }
}

/** Known registrations, judged with no reason written: `flag` means the check would report it. */
export const PREFIX_CANARIES: readonly Canary<string>[] = [
  {
    name: 'a reader with no gate',
    input: "hono.use('/a', authMiddleware(auth))",
    expect: 'flag',
    why: 'The plainest self-gated prefix is no longer found.',
  },
  {
    name: 'a reader and its gate',
    input: "const chain = () => hono.use('/a', authMiddleware(auth)).use('/a', requireAuth())",
    expect: 'silent',
    why: 'A gated prefix is reported, so the rows would stop meaning anything.',
  },
  {
    name: 'a gate standing in the other arm only',
    input:
      "const chain = () => auth ? hono.use('/a', authMiddleware(auth)) : hono.use('/a', requireAuth())",
    expect: 'flag',
    why: 'A gate of the no-sign-in chain covers the chain that has one.',
  },
  {
    name: 'a reader bound to a name first',
    input: "const read = authMiddleware(auth); hono.use('/a', (c, next) => read(c, next))",
    expect: 'flag',
    why: 'A registration through a local name is no longer followed.',
  },
  {
    name: 'a reader that leaves its module',
    input: 'export const read = authMiddleware(auth)',
    expect: 'flag',
    why: 'A registration made in another module goes unread instead of failing.',
  },
  {
    name: 'a middleware that reads no session',
    input: "hono.use('/a', rateLimit())",
    expect: 'silent',
    why: 'Any registration at all is taken for a session reader.',
  },
]

const CHECK = 'check-permission-evaluator-drift'

/** Review every prefix of `src/`. THROWS when the scan no longer reads the tree. */
export const reviewSelfGatedPrefixes = (modules: readonly SourceModule[]): PrefixReview => {
  runCanaries(CHECK, PREFIX_CANARIES, (source) => {
    const sf = parseModule('/canary/routes.ts', source)
    return comparePrefixes([['canary/routes.ts', sf]], new Map(), new Map()).report !== undefined
  })
  const review = comparePrefixes(modules, SELF_GATED_PREFIXES, SESSION_WRITERS)
  assertFloors([
    {
      check: CHECK,
      name: 'route registration(s) taking the session reader',
      actual: review.registrations,
      min: 80,
      why: 'Every signed-in API family registers it, a gate beside it or not, so the count moves with the API and not with the review.',
    },
    {
      check: CHECK,
      name: 'module(s) registering the session reader',
      actual: review.files,
      min: 6,
      why: 'The registrations are spread over the guard modules and the route families: this check once read one module of them.',
    },
  ])
  return {
    report: review.report,
    census:
      `${review.prefixes} self-gated prefixes reviewed among the ${review.registrations} ` +
      `session-reader registrations of ${review.files} modules`,
  }
}
