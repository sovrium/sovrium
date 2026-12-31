/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `GET /api/admin/decisions` — the operator's read of the
 * architecture decision records an app declares beside the config they decided.
 *
 * Source story: docs/user-stories/as-business-admin/admin/decisions/catalog.md
 * Validates: US-ADMIN-DECISIONS-CATALOG
 * Config surface: `src/domain/models/app/decisions/` Wire contract:
 * `src/domain/models/api/admin/decisions/catalog.ts`
 *
 * Three of the ten carry more weight than the rest.
 *
 *   `-003` is what stops the endpoint being written as 404-when-absent. An
 *   operator whose app declares no decisions is not an error case: they get an
 *   empty register with four zero counts, and the console's empty state is
 *   drawn from that 200.
 *
 *   `-004` asserts on the SEGMENT-LESS path `/api/admin/decisions`, which is the
 *   one Hono's `/*` cannot match — a `requireAdminTier` mounted only on
 *   `/api/admin/decisions/*` leaves the bare path open and this is the test that
 *   says so. It also boots ONE app and reads it as admin first, because a 404
 *   from a guard and a 404 from a route that does not exist are the same three
 *   digits: without the admin 200 beside them, the two refusals prove nothing.
 *
 *   `-010` is a NEGATIVE criterion and the one most likely to be "fixed" into a
 *   bug. `touches` is a display string and is deliberately NOT resolved against
 *   the config — a superseded decision names config that is gone BY DEFINITION,
 *   so a cross-reference rule here would refuse a boot for being honest about
 *   history. If a future change makes `-010` fail, the change is wrong, not the
 *   spec.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Decisions Admin' }
const AUTH = { strategies: [{ type: 'emailAndPassword' }] } as const

interface DecisionRecord {
  readonly id: string
  readonly title: string
  readonly status: 'accepted' | 'proposed' | 'superseded'
  readonly date: string
  readonly deciders: readonly string[]
  readonly supersedes?: string
  readonly supersededBy?: string
  readonly touches: readonly string[]
  readonly context: string
  readonly decision: string
  readonly consequences: string
}

/**
 * The envelope, flat by design. A `kpi` binds a flat scalar and `$record.`
 * addresses a flat key, so `$record.accepted` resolves where
 * `$record.totals.accepted` would print `[object Object].accepted` — a
 * rendering defect no status check catches.
 */
interface CatalogResponse {
  readonly decisions: readonly DecisionRecord[]
  readonly total: number
  readonly accepted: number
  readonly proposed: number
  readonly superseded: number
}

/**
 * Five records drawn from the reference fixture, chosen so that three separate
 * readings are each a difference rather than a coincidence:
 *
 *   ORDER      declared order is [002, 005, 007, 010, 012]. By date ascending
 *              it would be [002, 010, 005, 007, 012]; newest-first it would be
 *              [012, 007, 005, 010, 002]. All three differ, so `-001`'s order
 *              assertion fails on an endpoint that sorts instead of returning
 *              what the file says.
 *   COUNTS     3 accepted, 1 proposed, 1 superseded — three distinct non-zero
 *              values, so `-002` cannot pass on an implementation that reports
 *              the same number four times.
 *   DECIDERS   ADR-007 has two names and ADR-010 has one. The one-name record
 *              is the sharper half of `-005`: joined, it renders as the bare
 *              string `'Basile'`, which is what a copy-paste from the console
 *              canvas fixture produces.
 */
const REGISTER = [
  {
    id: 'ADR-002',
    title: 'SQLite on the workshop server',
    status: 'superseded',
    date: '2026-02-27',
    deciders: ['Basile'],
    supersededBy: 'ADR-007',
    touches: ['engine › DATABASE_URL'],
    context:
      'The pilot ran on the workshop PC. A single-file database needed no service to install and could be copied to a USB key at night.',
    decision:
      'The engine runs on its SQLite default: no DATABASE_URL, one file beside the binary, a nightly copy.',
    consequences:
      'Zero operations for the pilot. Two people writing quotes at once hit the write lock more than once a day, which ADR-007 resolves.',
  },
  {
    id: 'ADR-005',
    title: 'Margins are hidden from the workshop and from viewers',
    status: 'accepted',
    date: '2026-05-06',
    deciders: ['Léa Fontaine'],
    touches: ['tables › quotes', 'tables › deals'],
    context:
      'The workshop reads quotes to plan fabrication. The margin and the deal probability are commercial information the owner does not want on the workshop floor.',
    decision:
      'Field-level permissions hide margin and probability from workshop and viewer on every table that carries them. Sales reads, admin and owner write.',
    consequences:
      'A workshop user sees the quote without its margin column. Any table added later that carries a price falls under the same rule.',
  },
  {
    id: 'ADR-007',
    title: 'Postgres for the shared instance',
    status: 'accepted',
    date: '2026-06-01',
    deciders: ['Léa Fontaine', 'Basile'],
    supersedes: 'ADR-002',
    touches: ['engine › DATABASE_URL'],
    context:
      'Fourteen accounts write to the app, two agents read it, and the nightly export locks the file for a minute. The SQLite write lock of ADR-002 was hit daily.',
    decision:
      'DATABASE_URL points at a managed Postgres in eu-west-3. The binary is unchanged; the migrations run at boot as before.',
    consequences:
      'Backups are the provider’s. The workshop PC no longer hosts anything; the app moved to its own domain with the 1.2.0 release.',
  },
  {
    id: 'ADR-010',
    title: 'Brevo sends every transactional email',
    status: 'accepted',
    date: '2026-03-25',
    deciders: ['Basile'],
    touches: ['connections › brevo-transactional', 'env › BREVO_API_KEY'],
    context:
      'Reminders, invitations and the quote-request acknowledgement need a sender with a reputation. The office mailbox is not one.',
    decision:
      'One Brevo API key in the environment; every email the app sends goes through it. Marketing mail stays out of the app.',
    consequences:
      'A missing BREVO_API_KEY blocks invitations at boot, which is why the key is required and shown on the Environment page.',
  },
  {
    id: 'ADR-012',
    title: 'The workshop signs in with magic links',
    status: 'proposed',
    date: '2026-09-04',
    deciders: ['Samir Haddad', 'Basile'],
    touches: ['auth'],
    context:
      'Workshop accounts share a tablet and forget passwords. Password resets are the most frequent support request.',
    decision:
      'Add the magic-link strategy for the workshop role; email and password remain for the office.',
    consequences:
      'One less password to forget. Sessions on a shared device need a shorter lifetime, which is a follow-up decision.',
  },
] as const

const DECLARED_IDS = ['ADR-002', 'ADR-005', 'ADR-007', 'ADR-010', 'ADR-012'] as const

const catalogApp = {
  name: 'admin-decisions-catalog',
  auth: AUTH,
  decisions: REGISTER,
} as const

/** The control for `-003`: the SAME app, declaring no register at all. */
const registerlessApp = {
  name: 'admin-decisions-registerless',
  auth: AUTH,
} as const

/** A two-record register that `-006` … `-009` each break in exactly one way. */
const LINEAGE_PAIR = [
  {
    id: 'ADR-002',
    title: 'SQLite on the workshop server',
    status: 'superseded',
    date: '2026-02-27',
    deciders: ['Basile'],
    supersededBy: 'ADR-007',
    touches: ['engine › DATABASE_URL'],
    context: 'The pilot ran on the workshop PC.',
    decision: 'The engine runs on its SQLite default.',
    consequences: 'Two writers hit the write lock daily.',
  },
  {
    id: 'ADR-007',
    title: 'Postgres for the shared instance',
    status: 'accepted',
    date: '2026-06-01',
    deciders: ['Basile'],
    supersedes: 'ADR-002',
    touches: ['engine › DATABASE_URL'],
    context: 'Fourteen accounts write to the app.',
    decision: 'DATABASE_URL points at a managed Postgres.',
    consequences: 'Backups are the provider’s.',
  },
] as const

const danglingApp = {
  name: 'admin-decisions-dangling',
  auth: AUTH,
  decisions: [{ ...LINEAGE_PAIR[0], supersededBy: 'ADR-099' }],
} as const

const oneSidedApp = {
  name: 'admin-decisions-one-sided',
  auth: AUTH,
  // ADR-002 points at ADR-007; ADR-007 does not point back.
  decisions: [LINEAGE_PAIR[0], { ...LINEAGE_PAIR[1], supersedes: undefined }],
} as const

const duplicateIdApp = {
  name: 'admin-decisions-duplicate-id',
  auth: AUTH,
  decisions: [
    { ...LINEAGE_PAIR[1], id: 'ADR-005', supersedes: undefined },
    { ...LINEAGE_PAIR[1], id: 'ADR-005', supersedes: undefined, title: 'A different decision' },
  ],
} as const

const badDateApp = {
  name: 'admin-decisions-bad-date',
  auth: AUTH,
  // The realistic mistake: a day-first European date rather than an ISO one.
  decisions: [{ ...LINEAGE_PAIR[1], supersedes: undefined, date: '01/06/2026' }],
} as const

/**
 * A register whose every `touches` entry names something the config does NOT
 * contain — an engine environment variable, a table that was dropped, and a
 * bare top-level key. This is `-010`'s subject and it must BOOT.
 */
const untetheredTouchesApp = {
  name: 'admin-decisions-untethered-touches',
  auth: AUTH,
  decisions: [
    {
      ...LINEAGE_PAIR[1],
      supersedes: undefined,
      touches: ['engine › DATABASE_URL', 'tables › quotes', 'auth'],
    },
  ],
} as const

/** The message a boot refusal carried, or `''` when the boot succeeded. */
const bootRefusal = async (boot: Promise<unknown>): Promise<string> => {
  try {
    await boot
    return ''
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

/**
 * A storefront whose accepted decision accepts three findings, of which one
 * still matches the config: the quote form is open to visitors. The other two
 * are stale: `brochure-request` is not a form of this app, and `price-list` is
 * restricted to named roles, so it raises no open read.
 */
const staleAcceptanceApp = {
  name: 'decisions-stale-acceptance',
  auth: AUTH,
  tables: [
    {
      id: 1,
      name: 'price-list',
      permissions: { read: ['admin', 'member'] },
      fields: [{ id: 1, name: 'item', type: 'single-line-text', required: true }],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'quote-request',
      title: 'Request a quote',
      path: '/quote',
      submitTo: { storeSubmission: true },
      fields: [{ kind: 'standalone', name: 'message', inputType: 'long-text' }],
    },
  ],
  decisions: [
    {
      id: 'ADR-004',
      title: 'Prospects ask for a quote before they have an account',
      status: 'accepted',
      date: '2026-11-20',
      deciders: ['Léa Fontaine'],
      touches: ['forms › quote-request', 'tables › price-list'],
      context: 'Prospects ask for a quote before they open an account.',
      decision: 'The quote form takes requests from visitors.',
      consequences: 'The Organisation page lists it as accepted.',
      accepts: [
        { finding: 'public-write', form: 'quote-request' },
        { finding: 'public-write', form: 'brochure-request' },
        { finding: 'open-rung-read', table: 'price-list' },
      ],
    },
  ],
} as const

test.describe('US-ADMIN-DECISIONS-CATALOG: the decisions behind the app an operator inherited', () => {
  test(
    'ADMIN-DECISIONS-CATALOG-001: an admin reads every declared decision, in declared order, with all four Nygard parts',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: an admin on an app declaring a five-record register
      await startServerWithSchema(catalogApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the register is read
      const response = await request.get('/api/admin/decisions')

      // THEN: every record comes back, under a top-level `decisions` key
      expect(response.status()).toBe(200)
      const body = (await response.json()) as CatalogResponse
      expect(body.decisions).toHaveLength(5)

      // THEN: in DECLARED order. Not date order and not newest-first — both of
      // those permute this register, so this assertion is what distinguishes
      // "returned the file" from "returned a sort of the file". The console
      // does its own ordering; the endpoint is the record.
      expect(body.decisions.map((record) => record.id)).toEqual([...DECLARED_IDS])

      // THEN: each record carries Nygard's four parts — the three prose fields
      // plus the status that makes a register a register. A projection that
      // dropped `consequences` would still list five rows with five titles,
      // which is why the assertion is on the CONTENT of one record rather than
      // on the shape of the list.
      const postgres = body.decisions.find((record) => record.id === 'ADR-007')
      expect(postgres?.status).toBe('accepted')
      expect(postgres?.context).toContain('Fourteen accounts write to the app')
      expect(postgres?.decision).toContain('managed Postgres in eu-west-3')
      expect(postgres?.consequences).toContain('The workshop PC no longer hosts anything')

      // THEN: the lineage pair is carried both ways, because both are authored
      expect(postgres?.supersedes).toBe('ADR-002')
      expect(body.decisions.find((record) => record.id === 'ADR-002')?.supersededBy).toBe('ADR-007')
    }
  )

  test(
    'ADMIN-DECISIONS-CATALOG-002: the response carries flat total, accepted, proposed and superseded counts',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a register of 3 accepted, 1 proposed and 1 superseded
      await startServerWithSchema(catalogApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the register is read
      const body = (await (await request.get('/api/admin/decisions')).json()) as CatalogResponse

      // THEN: four counts, as FLAT siblings of `decisions`. Reading them off the
      // top level is the discriminating half: nested under a `totals` object
      // these four reads are `undefined` and every one of them fails.
      expect(body.total).toBe(5)
      expect(body.accepted).toBe(3)
      expect(body.proposed).toBe(1)
      expect(body.superseded).toBe(1)

      // THEN: and there is no nested twin to bind to by mistake. A `kpi` binds a
      // flat scalar, so `$record.totals.accepted` would print
      // `[object Object].accepted` — a defect that leaves the status at 200.
      expect(body).not.toHaveProperty('totals')

      // THEN: the counts describe THIS register rather than a constant. Three
      // distinct non-zero values, cross-checked against the list they summarise.
      expect(body.decisions.filter((record) => record.status === 'accepted')).toHaveLength(
        body.accepted
      )
      expect(body.decisions).toHaveLength(body.total)
    }
  )

  test(
    'ADMIN-DECISIONS-CATALOG-003: an app declaring no decisions answers 200 with an empty list and four zero counts',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: the same app, declaring no register at all
      await startServerWithSchema(registerlessApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the register is read
      const response = await request.get('/api/admin/decisions')

      // THEN: 200 — NOT 404. An operator who declared no decisions is not an
      // error, and the console's empty state is drawn from this body. A
      // 404-when-absent implementation is also indistinguishable from an
      // unmounted route, which is the second reason this cannot be a 404.
      expect(response.status()).toBe(200)
      const body = (await response.json()) as CatalogResponse
      expect(body.decisions).toEqual([])
      expect(body.total).toBe(0)
      expect(body.accepted).toBe(0)
      expect(body.proposed).toBe(0)
      expect(body.superseded).toBe(0)
    }
  )

  test(
    'ADMIN-DECISIONS-CATALOG-004: a member and an anonymous caller both get 404 from the segment-less path — never 401 or 403',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, createAuthenticatedUser, request }) => {
      // GIVEN: one boot carrying the register
      await startServerWithSchema(catalogApp, { adminBootstrap: ADMIN })

      // GIVEN: the admin reads it first. This is the POSITIVE CONTROL and it is
      // not optional: a 404 from a guard and a 404 from a route that was never
      // mounted are the same three digits, so without a 200 on the same boot
      // the two refusals below would pass on an endpoint that does not exist.
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      expect((await request.get('/api/admin/decisions')).status()).toBe(200)

      // WHEN: a member asks for the same path
      await createAuthenticatedUser({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'Member',
      })

      // THEN: 404. Standing rule S1 — an authenticated non-admin receiving 403
      // learns the endpoint exists, which is the enumeration the rule denies.
      expect((await request.get('/api/admin/decisions')).status()).toBe(404)

      // WHEN: nobody is signed in
      await request.post('/api/auth/sign-out')

      // THEN: 404 again, and on the SEGMENT-LESS path specifically. Hono's `/*`
      // requires at least one segment, so a `requireAdminTier` mounted only on
      // `/api/admin/decisions/*` leaves exactly this URL open. Asserting here
      // rather than on a child path is the whole point of the test.
      expect((await request.get('/api/admin/decisions')).status()).toBe(404)
    }
  )

  test(
    'ADMIN-DECISIONS-CATALOG-005: deciders round-trips as an array of names, not a joined string',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a register with a two-name record and a one-name record
      await startServerWithSchema(catalogApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the register is read
      const body = (await (await request.get('/api/admin/decisions')).json()) as CatalogResponse
      const decidersOf = (id: string) => body.decisions.find((record) => record.id === id)?.deciders

      // THEN: two names arrive as two elements. Joined they would render as
      // 'Léa Fontaine, Basile'.
      expect(decidersOf('ADR-007')).toEqual(['Léa Fontaine', 'Basile'])

      // THEN: and ONE name still arrives as an array. This is the sharper half:
      // a joined single name is the bare string 'Basile', which is structurally
      // indistinguishable from a correct value until something tries to filter
      // on it — at which point it iterates six characters instead of one name.
      expect(decidersOf('ADR-010')).toEqual(['Basile'])
      expect(Array.isArray(decidersOf('ADR-010'))).toBe(true)
    }
  )

  test(
    'ADMIN-DECISIONS-CATALOG-006: a supersededBy naming no declared decision is refused at boot',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a register whose only record is superseded by a record that is
      // not in it

      // WHEN: the app is booted
      const message = await bootRefusal(
        startServerWithSchema(danglingApp, { adminBootstrap: ADMIN })
      )

      // THEN: the boot is refused, and the refusal names the id that does not
      // resolve. A permanently dead cross-reference is a chip the console paints
      // and that navigates nowhere; unlike `touches`, the lineage links ARE
      // dereferenced, which is what earns them a decode rule.
      expect(message).not.toBe('')
      expect(message).toContain('ADR-099')
    }
  )

  test(
    'ADMIN-DECISIONS-CATALOG-007: a one-sided lineage link is refused at boot, naming both records',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: ADR-002 declares it was superseded by ADR-007, and ADR-007 does
      // not declare that it supersedes anything

      // WHEN: the app is booted
      const message = await bootRefusal(
        startServerWithSchema(oneSidedApp, { adminBootstrap: ADMIN })
      )

      // THEN: refused. Both fields are authored rather than one derived from the
      // other — `app.ts` is a file a human reads, and deriving `supersedes`
      // would put a row on the console's Record panel that is in no file. The
      // price of authoring both is that they can disagree, and a disagreement
      // renders a lineage chip on one screen and a dash on the other.
      expect(message).not.toBe('')

      // THEN: and it names BOTH ends, because an operator handed only one id
      // still has to go looking for the other to know what to write.
      expect(message).toContain('ADR-002')
      expect(message).toContain('ADR-007')
    }
  )

  test(
    'ADMIN-DECISIONS-CATALOG-008: two decisions sharing an id are refused at boot',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: two records, both claiming ADR-005

      // WHEN: the app is booted
      const message = await bootRefusal(
        startServerWithSchema(duplicateIdApp, { adminBootstrap: ADMIN })
      )

      // THEN: refused, naming the id that is claimed twice. `id` is deliberately
      // free-form — pinning `^ADR-\d{3}$` would refuse DEC-001, RFC-12 and
      // OPS-092, which are conventions teams actually use — so uniqueness is the
      // ONLY property the register needs from it, and it is the property the
      // lineage links resolve by.
      expect(message).not.toBe('')
      expect(message).toContain('ADR-005')
    }
  )

  test(
    'ADMIN-DECISIONS-CATALOG-009: a date that is not an ISO calendar day is refused at boot',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a day-first European date, which is the realistic mistake

      // WHEN: the app is booted
      const message = await bootRefusal(
        startServerWithSchema(badDateApp, { adminBootstrap: ADMIN })
      )

      // THEN: refused. The console's "Newest first" is a `localeCompare` over
      // the raw string — chronological for ISO-8601 calendar days and silently
      // wrong for anything else, which is a sort that looks like it worked.
      expect(message).not.toBe('')

      // THEN: the refusal locates the field. Asserted on the PATH rather than on
      // prose: the decoder owns the wording of its own message, and a spec that
      // pinned the sentence would go red on a better one. `decisions` and `date`
      // are in the path whatever the annotation says.
      expect(message).toContain('decisions')
      expect(message).toContain('date')
    }
  )

  test(
    'ADMIN-DECISIONS-CATALOG-010: a touches entry naming no config node BOOTS and round-trips verbatim',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: a register whose every `touches` entry names something the config
      // does not contain — an engine environment variable, a table that is not
      // declared, and a bare top-level key
      await startServerWithSchema(untetheredTouchesApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the register is read
      const response = await request.get('/api/admin/decisions')

      // THEN: it BOOTED. A decision necessarily outlives what it decided. ADR-002
      // documents the SQLite era of an app that now runs Postgres, and a superseded
      // decision names config that is gone BY DEFINITION. A decode rule here would
      // refuse a boot because the register was honest about its own history — which
      // would teach operators to delete their record.
      expect(response.status()).toBe(200)
      const body = (await response.json()) as CatalogResponse

      // THEN: and the strings come back exactly as authored — the ` › ` is a
      // U+203A the CONSOLE renders as a separator, not a path the schema splits
      // on, so the register stores what the author wrote.
      expect(body.decisions[0]?.touches).toEqual([
        'engine › DATABASE_URL',
        'tables › quotes',
        'auth',
      ])
    }
  )

  test(
    'ADMIN-DECISIONS-CATALOG-011: an acceptance whose finding the config no longer raises is a validate warning naming it, never a refusal',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, request }) => {
      // GIVEN: an accepted decision accepting the open quote form, a form the
      // app does not declare, and an open read the price list does not have
      const configPath = await createTempConfigFile(JSON.stringify(staleAcceptanceApp), 'json')
      try {
        // WHEN: the config is validated
        const { stdout, stderr, exitCode } = await captureCliCommand('validate', [configPath])
        const output = stdout + stderr

        // THEN: it validates: a register honest about a closed exposure is not an error
        expect(exitCode, output).toBe(0)

        // AND: one warning names the decision, the finding and the missing form
        expect(output).toMatch(/Warning:.*ADR-004.*public-write.*brochure-request/)

        // AND: one names the table that does not raise the finding
        expect(output).toMatch(/Warning:.*ADR-004.*open-rung-read.*price-list/)

        // AND: the acceptance that still matches is not warned about
        expect(output).not.toMatch(/Warning:.*quote-request/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }

      // AND: the same config boots, and its register reads as declared
      await startServerWithSchema(staleAcceptanceApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const response = await request.get('/api/admin/decisions')
      expect(response.status()).toBe(200)
    }
  )

  test(
    'ADMIN-DECISIONS-CATALOG-REGRESSION: read the register with its counts, refuse a non-admin with 404, and refuse a dangling and a one-sided lineage',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, createAuthenticatedUser, request }) => {
      // GIVEN: an admin on the five-record register
      await startServerWithSchema(catalogApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      await test.step('ADMIN-DECISIONS-CATALOG-001: every record comes back in declared order', async () => {
        const response = await request.get('/api/admin/decisions')
        expect(response.status()).toBe(200)
        const body = (await response.json()) as CatalogResponse
        expect(body.decisions.map((record) => record.id)).toEqual([...DECLARED_IDS])
        const postgres = body.decisions.find((record) => record.id === 'ADR-007')
        expect(postgres?.context).toContain('Fourteen accounts write to the app')
        expect(postgres?.decision).toContain('managed Postgres in eu-west-3')
        expect(postgres?.consequences).toContain('The workshop PC no longer hosts anything')
      })

      await test.step('ADMIN-DECISIONS-CATALOG-002: the four counts are flat siblings of the list', async () => {
        const body = (await (await request.get('/api/admin/decisions')).json()) as CatalogResponse
        expect(body.total).toBe(5)
        expect(body.accepted).toBe(3)
        expect(body.proposed).toBe(1)
        expect(body.superseded).toBe(1)
        expect(body).not.toHaveProperty('totals')
      })

      await test.step('ADMIN-DECISIONS-CATALOG-005: deciders is an array on one name as well as two', async () => {
        const body = (await (await request.get('/api/admin/decisions')).json()) as CatalogResponse
        const decidersOf = (id: string) =>
          body.decisions.find((record) => record.id === id)?.deciders
        expect(decidersOf('ADR-007')).toEqual(['Léa Fontaine', 'Basile'])
        expect(decidersOf('ADR-010')).toEqual(['Basile'])
      })

      await test.step('ADMIN-DECISIONS-CATALOG-004: a member, then an anonymous caller, gets 404', async () => {
        await createAuthenticatedUser({
          email: 'member@example.com',
          password: 'MemberPass123!',
          name: 'Member',
        })
        expect((await request.get('/api/admin/decisions')).status()).toBe(404)
        await request.post('/api/auth/sign-out')
        expect((await request.get('/api/admin/decisions')).status()).toBe(404)
      })

      await test.step('ADMIN-DECISIONS-CATALOG-003: an app with no register answers 200 and four zeroes', async () => {
        await startServerWithSchema(registerlessApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const response = await request.get('/api/admin/decisions')
        expect(response.status()).toBe(200)
        const body = (await response.json()) as CatalogResponse
        expect(body.decisions).toEqual([])
        expect(body.total).toBe(0)
        expect(body.accepted).toBe(0)
      })

      await test.step('ADMIN-DECISIONS-CATALOG-010: an untethered touches entry boots and round-trips', async () => {
        await startServerWithSchema(untetheredTouchesApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const response = await request.get('/api/admin/decisions')
        expect(response.status()).toBe(200)
        const body = (await response.json()) as CatalogResponse
        expect(body.decisions[0]?.touches).toEqual([
          'engine › DATABASE_URL',
          'tables › quotes',
          'auth',
        ])
      })

      await test.step('ADMIN-DECISIONS-CATALOG-011: a stale acceptance is a validate warning, never a refusal, and the config boots', async () => {
        const configPath = await createTempConfigFile(JSON.stringify(staleAcceptanceApp), 'json')
        try {
          const { stdout, stderr, exitCode } = await captureCliCommand('validate', [configPath])
          const output = stdout + stderr
          expect(exitCode, output).toBe(0)
          expect(output).toMatch(/Warning:.*ADR-004.*public-write.*brochure-request/)
          expect(output).toMatch(/Warning:.*ADR-004.*open-rung-read.*price-list/)
          expect(output).not.toMatch(/Warning:.*quote-request/)
        } finally {
          await cleanupTempConfigFile(configPath)
        }
        await startServerWithSchema(staleAcceptanceApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const response = await request.get('/api/admin/decisions')
        expect(response.status()).toBe(200)
      })

      await test.step('ADMIN-DECISIONS-CATALOG-006: a dangling supersededBy is refused at boot', async () => {
        const message = await bootRefusal(
          startServerWithSchema(danglingApp, { adminBootstrap: ADMIN })
        )
        expect(message).toContain('ADR-099')
      })

      await test.step('ADMIN-DECISIONS-CATALOG-007: a one-sided lineage is refused, naming both ends', async () => {
        const message = await bootRefusal(
          startServerWithSchema(oneSidedApp, { adminBootstrap: ADMIN })
        )
        expect(message).toContain('ADR-002')
        expect(message).toContain('ADR-007')
      })

      await test.step('ADMIN-DECISIONS-CATALOG-008: a duplicated id is refused at boot', async () => {
        const message = await bootRefusal(
          startServerWithSchema(duplicateIdApp, { adminBootstrap: ADMIN })
        )
        expect(message).toContain('ADR-005')
      })

      await test.step('ADMIN-DECISIONS-CATALOG-009: a non-ISO date is refused at boot', async () => {
        const message = await bootRefusal(
          startServerWithSchema(badDateApp, { adminBootstrap: ADMIN })
        )
        expect(message).toContain('decisions')
        expect(message).toContain('date')
      })
    }
  )
})
