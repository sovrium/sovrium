/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeSafe, decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminOrganisationGraphQuerySchema, adminOrganisationGraphResponseSchema } from './graph'

/**
 * Unit tier for `GET /api/admin/organisation/graph`'s wire contract.
 *
 * What this tier sees that the E2E specs cannot: the REJECTIONS. No HTTP caller
 * can make the endpoint emit a negative blast radius, an `ops` letter outside
 * the alphabet, or an extra key carrying an email — those are producer bugs, and
 * this schema is the last thing between one and a published response. So the
 * accept cases below are a sanity floor and the reject cases are the point.
 *
 * The fixture is the configuration the design of record was drawn against: Lea
 * Fontaine bridging Sales and Office, `companies` and `materials` open to the
 * `*` rung, and one unauthenticated write.
 */

const GENERATED_AT = '2026-09-16T08:14:02.000Z'

/** A resolved graph with all three node groups, both edge classes, and the three findings. */
const populated = {
  nodes: [
    {
      id: 'p_lea_fontaine',
      kind: 'person',
      inFinding: true,
      label: 'Lea Fontaine',
      detail: '2 teams',
      // Consistent with the edges below, deliberately: she stands in Sales and
      // Office (2), which lead to `invoices` and the triage agent (2), of which
      // only `invoices` is writable — `AI` is not a write rung.
      holds: 2,
      reaches: 2,
      writes: 1,
      duplicateRoutes: 0,
    },
    // A principal holding nothing STILL carries the four figures. Zero is a
    // measured answer; absence would make him indistinguishable from a table.
    {
      id: 'p_paul_girard',
      kind: 'person',
      inFinding: false,
      label: 'Paul Girard',
      holds: 0,
      reaches: 0,
      writes: 0,
      duplicateRoutes: 0,
    },
    {
      id: 'ag_triage',
      kind: 'agent',
      inFinding: false,
      label: 'triage-assistant',
      holds: 0,
      reaches: 0,
      writes: 0,
      duplicateRoutes: 0,
    },
    { id: 'r_admin', kind: 'role', label: 'admin', level: 3, inFinding: false },
    { id: 'r_sales', kind: 'role', label: 'Sales', level: 2, inFinding: true },
    { id: 'tm_office', kind: 'team', label: 'Office', detail: '4 members', inFinding: true },
    { id: 'open', kind: 'open', label: '*', inFinding: false },
    { id: 'tb_invoices', kind: 'table', label: 'invoices', family: 'tables', inFinding: false },
    { id: 'tb_companies', kind: 'table', label: 'companies', family: 'tables', inFinding: true },
    { id: 'pg_pricing', kind: 'page', label: '/pricing', family: 'pages', inFinding: false },
    { id: 'fm_quote', kind: 'form', label: 'quote-request', family: 'forms', inFinding: true },
    { id: 'bk_uploads', kind: 'bucket', label: 'uploads', family: 'buckets', inFinding: false },
    {
      id: 'ar_triage',
      kind: 'agent-resource',
      label: 'triage-assistant',
      family: 'agents',
      inFinding: false,
    },
    {
      id: 'au_deal_won',
      kind: 'automation',
      label: 'deal-won-invoice',
      state: 'paused',
      inFinding: false,
    },
    { id: 'st_read', kind: 'step', label: 'read invoices', inFinding: false },
  ],
  // Every edge carries the display name of each endpoint, byte-identical to the
  // label of the node its id resolves to. The consumer is a flat row binding
  // that cannot join these two arrays, which is the whole reason the copy
  // exists — see `edgeEndpointLabel`.
  edges: [
    {
      id: 'e_lea_sales',
      from: 'p_lea_fontaine',
      to: 'r_sales',
      fromLabel: 'Lea Fontaine',
      toLabel: 'Sales',
      kind: 'member',
    },
    {
      id: 'e_lea_office',
      from: 'p_lea_fontaine',
      to: 'tm_office',
      fromLabel: 'Lea Fontaine',
      toLabel: 'Office',
      kind: 'member',
    },
    {
      id: 'e_sales_invoices',
      from: 'r_sales',
      to: 'tb_invoices',
      fromLabel: 'Sales',
      toLabel: 'invoices',
      kind: 'grant',
      ops: 'RCUD',
    },
    {
      id: 'e_open_companies',
      from: 'open',
      to: 'tb_companies',
      fromLabel: '*',
      toLabel: 'companies',
      kind: 'grant',
      ops: 'R',
    },
    {
      id: 'e_open_quote',
      from: 'open',
      to: 'fm_quote',
      fromLabel: '*',
      toLabel: 'quote-request',
      kind: 'grant',
      ops: 'W',
      viaOpenRung: true,
    },
    {
      id: 'e_sales_triage',
      from: 'r_sales',
      to: 'ar_triage',
      fromLabel: 'Sales',
      toLabel: 'triage-assistant',
      kind: 'trigger',
      ops: 'AI',
    },
    {
      id: 'e_triage_admin',
      from: 'ag_triage',
      to: 'r_admin',
      fromLabel: 'triage-assistant',
      toLabel: 'admin',
      kind: 'escalation',
    },
    {
      id: 'e_step',
      from: 'au_deal_won',
      to: 'st_read',
      fromLabel: 'deal-won-invoice',
      toLabel: 'read invoices',
      kind: 'step',
    },
  ],
  findings: [
    {
      id: 'fd_public_write',
      kind: 'public-write',
      severity: 'critical',
      blastRadius: 'unbounded',
      subjects: ['quote-request'],
      message: 'The widest write in the app is unauthenticated.',
      nodes: ['fm_quote'],
    },
    {
      id: 'fd_open_read',
      kind: 'open-rung-read',
      severity: 'warning',
      blastRadius: 15,
      subjects: ['companies', 'materials'],
      message: 'companies and materials are readable by every signed-in principal.',
      nodes: ['tb_companies'],
    },
    {
      id: 'fd_bridge',
      kind: 'single-bridge',
      severity: 'notice',
      blastRadius: 1,
      subjects: ['Lea Fontaine'],
      message: 'Lea Fontaine is the only bridge between Sales and Office.',
      // The person, then the two parts of the graph she joins.
      nodes: ['p_lea_fontaine', 'r_sales', 'tm_office'],
    },
  ],
  findingsCount: 3,
  findingsBySeverity: { critical: 1, warning: 1, notice: 1 },
  // The two narrowings a Matrix cell cannot show: one column restricted to two
  // named grants, and one op whose ROWS are filtered. The row entry carries no
  // `rung` and no `roles`, because a predicate names no role — and it carries no
  // predicate VALUE either, which is the S4 line this list is drawn on.
  exceptions: [
    {
      id: 'ex_invoices_amount_read',
      resourceNodeId: 'tb_invoices',
      resource: 'invoices',
      scope: 'field',
      op: 'read',
      field: 'amount',
      rung: 'roles',
      roles: ['engineer', 'group:finance'],
      detail: 'Only engineer and the finance group may read amount.',
    },
    {
      id: 'ex_invoices_row_read_owner',
      resourceNodeId: 'tb_invoices',
      resource: 'invoices',
      scope: 'row',
      op: 'read',
      field: 'owner_id',
      detail: 'Reads are filtered on owner_id.',
    },
  ],
  degraded: [],
  generatedAt: GENERATED_AT,
}

/** The cold-start shape: a configured instance with nothing worth flagging. */
const empty = {
  nodes: [],
  edges: [],
  findings: [],
  findingsCount: 0,
  findingsBySeverity: { critical: 0, warning: 0, notice: 0 },
  exceptions: [],
  degraded: [],
  generatedAt: GENERATED_AT,
}

/**
 * The envelope, widened to `unknown` members.
 *
 * Every reject case below is a body the SCHEMA must refuse, which means most of
 * them are bodies TypeScript would refuse first. Typing the clone against the
 * valid fixture would force a cast onto each one and turn a contract test into
 * an argument with the compiler; widening the members once keeps the cast count
 * at zero and puts the whole judgement on `decode`, where it belongs.
 */
interface GraphCandidate {
  nodes: unknown[]
  edges: unknown[]
  findings: unknown[]
  findingsCount?: unknown
  findingsBySeverity?: unknown
  exceptions?: unknown[]
  appliedNode?: unknown
  degraded: unknown[]
  generatedAt: unknown
}

/** Deep-clone the fixture so a per-test mutation cannot leak into its neighbours. */
const clone = (): GraphCandidate => JSON.parse(JSON.stringify(populated)) as GraphCandidate

const decode = decodeSafe(adminOrganisationGraphResponseSchema)

describe('adminOrganisationGraphResponseSchema — accepts', () => {
  test('a resolved graph with every node group, both edge classes and all three findings', () => {
    const parsed = decodeOrThrow(adminOrganisationGraphResponseSchema)(populated)

    expect(parsed.nodes).toHaveLength(15)
    expect(parsed.edges).toHaveLength(8)
    expect(parsed.findings).toHaveLength(3)
    expect(parsed.degraded).toEqual([])
  })

  test('an empty graph — a configured instance that exposes nothing structural', () => {
    const parsed = decodeOrThrow(adminOrganisationGraphResponseSchema)(empty)

    expect(parsed.nodes).toEqual([])
    expect(parsed.findings).toEqual([])
  })

  test('both blast-radius spellings: a finite count and the `unbounded` literal', () => {
    const parsed = decodeOrThrow(adminOrganisationGraphResponseSchema)(populated)

    // The union is the whole point of the field: anonymous exposure is not a
    // larger number, it is the absence of one, and the two spellings are how
    // that is said without a second flag that could contradict the first.
    expect(parsed.findings[0]?.blastRadius).toBe('unbounded')
    expect(parsed.findings[1]?.blastRadius).toBe(15)
  })

  test('every canonical `ops` spelling the vocabulary documents', () => {
    for (const ops of ['RCUD', 'RW', 'AI', 'R', 'W'] as const) {
      const candidate = clone()
      candidate.edges = [{ id: 'e', from: 'r_sales', to: 'tb_invoices', kind: 'grant', ops }]

      expect(decode(candidate).success, `ops "${ops}" must decode`).toBe(true)
    }
  })

  test('a degraded read names its unresolved sources beside the partial graph', () => {
    const candidate = clone()
    candidate.degraded = ['team-membership', 'automation-state']

    const parsed = decodeOrThrow(adminOrganisationGraphResponseSchema)(candidate)

    // Naming the source is the only channel that distinguishes "no team edges
    // because nobody is in a team" from "no team edges because the join failed".
    expect(parsed.degraded).toEqual(['team-membership', 'automation-state'])
  })

  test('an unrecognised degraded source name still decodes — degradation must not escalate', () => {
    const candidate = clone()
    candidate.degraded = ['a-source-added-after-this-schema-was-written']

    // Closing this vocabulary would mean a renamed source turns a degraded read
    // into a 500 at the response gate, which is the one outcome the field exists
    // to prevent.
    expect(decode(candidate).success).toBe(true)
  })
})

describe('adminOrganisationGraphResponseSchema — rejects (the producer bugs no caller can drive)', () => {
  test('a negative blast radius', () => {
    const candidate = clone()
    candidate.findings = [
      {
        id: 'f',
        kind: 'single-bridge',
        severity: 'notice',
        blastRadius: -1,
        subjects: ['Lea Fontaine'],
        message: 'm',
        nodes: ['tb_invoices'],
      },
    ]

    expect(decode(candidate).success).toBe(false)
  })

  test('a blast-radius string that is not the `unbounded` literal', () => {
    const candidate = clone()
    candidate.findings = [
      {
        id: 'f',
        kind: 'single-bridge',
        severity: 'notice',
        blastRadius: 'unknown',
        subjects: ['Lea Fontaine'],
        message: 'm',
        nodes: ['tb_invoices'],
      },
    ]

    // "unknown" is exactly the value a producer reaches for when it cannot
    // count, and it would sort nowhere. There are two spellings, not three.
    expect(decode(candidate).success).toBe(false)
  })

  test('an `ops` letter outside the closed alphabet', () => {
    const candidate = clone()
    candidate.edges = [{ id: 'e', from: 'r_sales', to: 'tb_invoices', kind: 'grant', ops: 'RX' }]

    // The Matrix fills its quadrant glyph by reading these letters, so a letter
    // it cannot place is a cell it cannot draw.
    expect(decode(candidate).success).toBe(false)
  })

  test('an empty `ops` string', () => {
    const candidate = clone()
    candidate.edges = [{ id: 'e', from: 'r_sales', to: 'tb_invoices', kind: 'grant', ops: '' }]

    // A grant permitting nothing is not a grant; absence is how "no ops" is said.
    expect(decode(candidate).success).toBe(false)
  })

  test('a node kind outside the closed set', () => {
    const candidate = clone()
    candidate.nodes = [{ id: 'n', kind: 'database', label: 'primary', inFinding: false }]

    expect(decode(candidate).success).toBe(false)
  })

  test('an edge kind outside the closed set', () => {
    const candidate = clone()
    candidate.edges = [{ id: 'e', from: 'p_lea_fontaine', to: 'r_sales', kind: 'owns' }]

    expect(decode(candidate).success).toBe(false)
  })

  test('a finding kind outside the closed set', () => {
    const candidate = clone()
    candidate.findings = [
      {
        id: 'f',
        kind: 'shadow-admin',
        severity: 'critical',
        blastRadius: 2,
        subjects: ['x'],
        message: 'm',
        nodes: ['tb_invoices'],
      },
    ]

    // The set is closed at three in v1 and widened by a schema change, so a
    // fourth kind arrives with its severity rule written down rather than
    // inferred by whoever renders it.
    expect(decode(candidate).success).toBe(false)
  })

  test('an empty node label', () => {
    const candidate = clone()
    candidate.nodes = [{ id: 'n', kind: 'table', label: '', family: 'tables', inFinding: false }]

    // A node the operator cannot name is a node they cannot act on.
    expect(decode(candidate).success).toBe(false)
  })

  test('an empty node id', () => {
    const candidate = clone()
    candidate.nodes = [
      { id: '', kind: 'table', label: 'invoices', family: 'tables', inFinding: false },
    ]

    // Edges address nodes by id, so an empty one is an unreachable node.
    expect(decode(candidate).success).toBe(false)
  })

  test('an empty `familyLabel` — a band heading that names nothing', () => {
    const candidate = clone()
    candidate.nodes = [
      {
        id: 'n',
        kind: 'table',
        label: 'invoices',
        family: 'tables',
        familyLabel: '',
        inFinding: false,
      },
    ]

    // Absence has one spelling: a family the read cannot word omits the key,
    // and the matrix falls back to the raw `family` value.
    expect(decode(candidate).success).toBe(false)
  })

  test('a family outside the five resource families', () => {
    const candidate = clone()
    candidate.nodes = [
      { id: 'n', kind: 'table', label: 'invoices', family: 'records', inFinding: false },
    ]

    expect(decode(candidate).success).toBe(false)
  })

  test('an empty subjects array on a finding', () => {
    const candidate = clone()
    candidate.findings = [
      {
        id: 'f',
        kind: 'open-rung-read',
        severity: 'warning',
        blastRadius: 3,
        subjects: [],
        message: 'Something is exposed.',
        nodes: ['tb_invoices'],
      },
    ]

    // A finding naming no subject gives the operator nothing to act on, and the
    // list that renders it would draw a row pointing at nothing. `Schema.Array`
    // admits `[]` by default, so the floor is an explicit check rather than a
    // property of the type.
    expect(decode(candidate).success).toBe(false)
  })

  test('a subject that is the empty string', () => {
    const candidate = clone()
    candidate.findings = [
      {
        id: 'f',
        kind: 'open-rung-read',
        severity: 'warning',
        blastRadius: 3,
        subjects: [''],
        message: 'Something is exposed.',
        nodes: ['tb_invoices'],
      },
    ]

    expect(decode(candidate).success).toBe(false)
  })

  test('an empty degraded source name', () => {
    const candidate = clone()
    candidate.degraded = ['']

    // `degraded: []` already means healthy. An empty name inside a non-empty
    // list would be a third spelling of "something, but I cannot say what".
    expect(decode(candidate).success).toBe(false)
  })

  test('a malformed `generatedAt`', () => {
    const candidate = clone()
    candidate.generatedAt = '16 September 2026'

    expect(decode(candidate).success).toBe(false)
  })

  test('an excess top-level key — the `strictKeys` gate that stops a raw row', () => {
    const candidate = { ...clone(), email: 'lea.fontaine@example.com' }

    // This is the S4 assertion of the whole file. A producer that widened its
    // projection and started spreading a DB row into the envelope would publish
    // an address here; `strictKeys` turns that into its own 500 instead.
    expect(decode(candidate).success).toBe(false)
  })

  test('an excess key on a node — the same gate one level down', () => {
    const candidate = clone()
    candidate.nodes = [
      {
        id: 'p',
        kind: 'person',
        label: 'Lea Fontaine',
        email: 'lea@example.com',
        inFinding: false,
      },
    ]

    // The likeliest real leak: a `person` node assembled by spreading a
    // `DirectoryUserRow`, which carries `email` whether or not anyone wanted it.
    expect(decode(candidate).success).toBe(false)
  })

  test('a `since` key — the field this contract deliberately does not have', () => {
    const candidate = { ...clone(), since: GENERATED_AT }

    // A sibling-shaped body is the easy mistake here, and it would assert a
    // boot-frozen provenance this read does not have: the config half is
    // resolved live, so nothing in it is anchored on the process start.
    expect(decode(candidate).success).toBe(false)
  })

  test('a missing `degraded` — required and empty, never absent', () => {
    const { degraded: _dropped, ...candidate } = clone()

    // Unlike attention's optional string, this one is required: an array has one
    // canonical empty value, so "every source was read" has exactly one spelling
    // and a client can read it without a presence check.
    expect(decode(candidate).success).toBe(false)
  })
})

/**
 * The optional half: edge labels, per-principal figures, exceptions, and the
 * `?node=` echo.
 *
 * Every key below is OPTIONAL ON THE WIRE, and the first test is the one that
 * matters most: a body carrying none of them must decode.
 */
describe('adminOrganisationGraphResponseSchema — the widening is additive', () => {
  test('a body carrying none of the optional widening keys still decodes', () => {
    // The findings counts are required, so a body has them even when it carries
    // no optional key.
    const shipped = {
      nodes: [
        { id: 'tb_invoices', kind: 'table', label: 'invoices', family: 'tables', inFinding: false },
      ],
      edges: [{ id: 'e', from: 'r_sales', to: 'tb_invoices', kind: 'grant', ops: 'RCUD' }],
      findings: [],
      findingsCount: 0,
      findingsBySeverity: { critical: 0, warning: 0, notice: 0 },
      degraded: [],
      generatedAt: GENERATED_AT,
    }

    // The compatibility proof: a producer that emits none of the optional keys
    // still satisfies the contract.
    const parsed = decodeOrThrow(adminOrganisationGraphResponseSchema)(shipped)

    expect(parsed.edges[0]?.fromLabel).toBeUndefined()
    expect(parsed.nodes[0]?.holds).toBeUndefined()
    expect(parsed.appliedNode).toBeUndefined()
  })

  test('an absent `exceptions` decodes to `[]` — one canonical empty value, like `degraded`', () => {
    const { exceptions: _dropped, ...candidate } = clone()

    const parsed = decodeOrThrow(adminOrganisationGraphResponseSchema)(candidate)

    // Optional on the WIRE so an older producer keeps decoding, required in the
    // decoded TYPE so a consumer never writes a presence check. That split is
    // exactly what `withDefault` buys and why `degraded`'s "an array has one
    // canonical empty value" argument applies here without a second spelling.
    expect(parsed.exceptions).toEqual([])
  })

  test('both exception scopes, and the shapes that differ between them', () => {
    const parsed = decodeOrThrow(adminOrganisationGraphResponseSchema)(populated)

    const field = parsed.exceptions[0]
    const row = parsed.exceptions[1]

    expect(field?.scope).toBe('field')
    expect(field?.rung).toBe('roles')
    expect(field?.roles).toEqual(['engineer', 'group:finance'])

    // A row predicate names no role, so both keys are absent rather than empty.
    // `roles: []` would be a second spelling of "no roles" competing with a
    // `rung` that already says the grant is not role-shaped.
    expect(row?.scope).toBe('row')
    expect(row?.rung).toBeUndefined()
    expect(row?.roles).toBeUndefined()
  })

  test('a `group:` prefix survives verbatim — the evaluator convention is not the schema’s to strip', () => {
    const parsed = decodeOrThrow(adminOrganisationGraphResponseSchema)(populated)

    // `group:<name>` is decoded at evaluation time over a plain `string[]`;
    // AppSchema does not model it. Stripping the prefix here would publish
    // `finance` as a ROLE, and there is no such role.
    expect(parsed.exceptions[0]?.roles).toContain('group:finance')
  })

  test('the `appliedNode` echo, on a narrowed body', () => {
    const candidate = { ...clone(), appliedNode: 'p_lea_fontaine' }

    const parsed = decodeOrThrow(adminOrganisationGraphResponseSchema)(candidate)

    // Without the echo a client cannot distinguish a server that honoured
    // `?node=` from one that ignored an unknown parameter — and on this page the
    // two differ by "this principal reaches everything".
    expect(parsed.appliedNode).toBe('p_lea_fontaine')
  })

  test('a resource node’s `familyLabel` — the family in the operator’s words', () => {
    const candidate = clone()
    candidate.nodes = [
      {
        id: 'tb_invoices',
        kind: 'table',
        label: 'invoices',
        family: 'tables',
        familyLabel: 'Tables',
        inFinding: false,
      },
    ]
    const parsed = decodeOrThrow(adminOrganisationGraphResponseSchema)(candidate)

    expect(parsed.nodes[0]?.familyLabel).toBe('Tables')
  })

  test('a principal figure of zero decodes — measured nothing is not missing nothing', () => {
    const parsed = decodeOrThrow(adminOrganisationGraphResponseSchema)(populated)

    expect(parsed.nodes[1]?.holds).toBe(0)
    expect(parsed.nodes[1]?.duplicateRoutes).toBe(0)
  })
})

describe('adminOrganisationGraphResponseSchema — the widening rejects (producer bugs, one level down)', () => {
  test('a negative principal figure', () => {
    const candidate = clone()
    candidate.nodes = [
      { id: 'p', kind: 'person', label: 'Lea Fontaine', holds: -1, inFinding: false },
    ]

    expect(decode(candidate).success).toBe(false)
  })

  test('a fractional principal figure — these are counts', () => {
    const candidate = clone()
    candidate.nodes = [
      { id: 'p', kind: 'person', label: 'Lea Fontaine', reaches: 2.5, inFinding: false },
    ]

    expect(decode(candidate).success).toBe(false)
  })

  test('an empty `fromLabel` — absence has one spelling, and it is not the empty string', () => {
    const candidate = clone()
    candidate.edges = [
      {
        id: 'e',
        from: 'r_sales',
        to: 'tb_invoices',
        fromLabel: '',
        toLabel: 'invoices',
        kind: 'grant',
      },
    ]

    // An empty label is worse than an absent one: it renders as a blank cell the
    // operator reads as "unnamed" rather than as "not computed".
    expect(decode(candidate).success).toBe(false)
  })

  test('an exception missing its `field` — a narrowing that names nothing narrows nothing visible', () => {
    const candidate = clone()
    candidate.exceptions = [
      {
        id: 'ex',
        resourceNodeId: 'tb_invoices',
        resource: 'invoices',
        scope: 'field',
        op: 'read',
        detail: 'Restricted.',
      },
    ]

    expect(decode(candidate).success).toBe(false)
  })

  test('an exception op outside the union of the two declaring vocabularies', () => {
    const candidate = clone()
    candidate.exceptions = [
      {
        id: 'ex',
        resourceNodeId: 'tb_invoices',
        resource: 'invoices',
        scope: 'field',
        op: 'update',
        field: 'amount',
        detail: 'Restricted.',
      },
    ]

    // `update` is the table's spelling. A field restriction says `write`, and a
    // consumer told to look for `update` rows would hunt for something that
    // cannot exist.
    expect(decode(candidate).success).toBe(false)
  })

  test('the domain’s fourth rung, `undeclared` — not an exception', () => {
    const candidate = clone()
    candidate.exceptions = [
      {
        id: 'ex',
        resourceNodeId: 'tb_invoices',
        resource: 'invoices',
        scope: 'field',
        op: 'read',
        field: 'amount',
        rung: 'undeclared',
        detail: 'Nothing declared.',
      },
    ]

    // `classifyPermissionRung` has four members and this list publishes three.
    // Admitting the fourth would turn the exceptions list into a census of every
    // field in the app that has no restriction.
    expect(decode(candidate).success).toBe(false)
  })

  test('an empty `roles` list on a `roles` rung', () => {
    const candidate = clone()
    candidate.exceptions = [
      {
        id: 'ex',
        resourceNodeId: 'tb_invoices',
        resource: 'invoices',
        scope: 'field',
        op: 'read',
        field: 'amount',
        rung: 'roles',
        roles: [],
        detail: 'Restricted.',
      },
    ]

    // AppSchema's own role list is min-length 1. An empty one here would claim a
    // restriction satisfied by nobody, which is a different fact entirely.
    expect(decode(candidate).success).toBe(false)
  })

  test('an excess key on an exception — the `strictKeys` gate reaching the newest struct', () => {
    const candidate = clone()
    candidate.exceptions = [
      {
        id: 'ex',
        resourceNodeId: 'tb_invoices',
        resource: 'invoices',
        scope: 'row',
        op: 'read',
        field: 'owner_id',
        detail: 'Reads are filtered on owner_id.',
        value: 'published',
      },
    ]

    // The likeliest leak on THIS struct, and the reason it is `strictKeys` like
    // every sibling: a producer spreading a decoded `RowLevelPredicate` would
    // carry its `value` — a configured literal — onto a body whose rule is that
    // every string is a NAME or a sentence about names.
    expect(decode(candidate).success).toBe(false)
  })

  test('an empty `appliedNode` — an echo of nothing is not an echo', () => {
    const candidate = { ...clone(), appliedNode: '' }

    expect(decode(candidate).success).toBe(false)
  })
})

describe('adminOrganisationGraphQuerySchema', () => {
  const decodeQuery = decodeSafe(adminOrganisationGraphQuerySchema)

  test('an absent `node` — the unfiltered read, which is every call the console makes today', () => {
    const parsed = decodeOrThrow(adminOrganisationGraphQuerySchema)({})

    expect(parsed.node).toBeUndefined()
  })

  test('a PRESENT `undefined` `node` — the trap `optionalField` exists for', () => {
    // A handler assembling an explicit allow-list object passes every declared
    // key, so an unsupplied parameter arrives present-and-undefined.
    // `Schema.optionalKey` is exact-optional and answers 400 to exactly this,
    // which is how a page that simply did not select a node gets an error.
    expect(decodeQuery({ node: undefined }).success).toBe(true)
  })

  test('a node id', () => {
    const parsed = decodeOrThrow(adminOrganisationGraphQuerySchema)({ node: 'role:engineer' })

    expect(parsed.node).toBe('role:engineer')
  })

  test('an empty `node` — `?node=` with nothing after it is a malformed request, not an unfiltered one', () => {
    expect(decodeQuery({ node: '' }).success).toBe(false)
  })

  test('an unrecognised parameter is tolerated — the console carries its own `?tab=`', () => {
    // Deliberately NOT `strictKeys`. This read is embedded in a tabbed page
    // whose tab lives in the same query string; 400-ing because the page
    // remembered which tab was open would be a self-inflicted outage.
    expect(decodeQuery({ node: 'role:engineer', tab: 'reach' }).success).toBe(true)
  })
})

/**
 * The findings count and the nodes each finding concerns — what the
 * Organisation page's findings layer reads: a count for its bar, and the node
 * ids to mark on whichever lens is open.
 */
describe('adminOrganisationGraphResponseSchema — the findings count and the nodes a finding concerns', () => {
  test('the count, the severity totals and each finding’s nodes decode', () => {
    const parsed = decodeOrThrow(adminOrganisationGraphResponseSchema)(populated)

    expect(parsed.findingsCount).toBe(3)
    expect(parsed.findingsBySeverity).toEqual({ critical: 1, warning: 1, notice: 1 })
    expect(parsed.findings[2]?.nodes).toEqual(['p_lea_fontaine', 'r_sales', 'tm_office'])
  })

  test('every node says whether a finding names it, and the named ones are exactly the findings’ nodes', () => {
    const parsed = decodeOrThrow(adminOrganisationGraphResponseSchema)(populated)
    const named = new Set(parsed.findings.flatMap((finding) => [...finding.nodes]))

    for (const node of parsed.nodes) {
      expect(node.inFinding, node.id).toBe(named.has(node.id))
    }
  })

  test('a node missing `inFinding` — required, false is said rather than left out', () => {
    const candidate = clone()
    const [first, ...rest] = candidate.nodes as Record<string, unknown>[]
    const { inFinding: _dropped, ...withoutFlag } = first ?? {}
    candidate.nodes = [withoutFlag, ...rest]

    expect(decode(candidate).success).toBe(false)
  })

  test('an `inFinding` that is not a boolean', () => {
    const candidate = clone()
    candidate.nodes = [
      { id: 'tb_invoices', kind: 'table', label: 'invoices', family: 'tables', inFinding: 'yes' },
    ]

    expect(decode(candidate).success).toBe(false)
  })

  test('a missing `findingsCount` — required, so a page never counts rows itself', () => {
    const { findingsCount: _dropped, ...candidate } = clone()

    expect(decode(candidate).success).toBe(false)
  })

  test('a negative or fractional `findingsCount`', () => {
    for (const findingsCount of [-1, 1.5]) {
      const candidate = clone()
      candidate.findingsCount = findingsCount

      expect(decode(candidate).success, `findingsCount ${findingsCount}`).toBe(false)
    }
  })

  test('a missing severity total — zero is said, never left out', () => {
    const candidate = clone()
    candidate.findingsBySeverity = { critical: 1, warning: 1 }

    expect(decode(candidate).success).toBe(false)
  })

  test('an excess key in the severity totals — the `strictKeys` gate', () => {
    const candidate = clone()
    candidate.findingsBySeverity = { critical: 1, warning: 1, notice: 1, info: 0 }

    expect(decode(candidate).success).toBe(false)
  })

  test('a finding naming no node — a finding a lens cannot mark', () => {
    const candidate = clone()
    candidate.findings = [
      {
        id: 'f',
        kind: 'open-rung-read',
        severity: 'warning',
        blastRadius: 3,
        subjects: ['companies'],
        message: 'Something is exposed.',
        nodes: [],
      },
    ]

    expect(decode(candidate).success).toBe(false)
  })

  test('a finding without `nodes`, or with an empty node id', () => {
    const base = {
      id: 'f',
      kind: 'open-rung-read',
      severity: 'warning',
      blastRadius: 3,
      subjects: ['companies'],
      message: 'Something is exposed.',
    }
    const missing = clone()
    missing.findings = [base]
    const blank = clone()
    blank.findings = [{ ...base, nodes: [''] }]

    expect(decode(missing).success).toBe(false)
    expect(decode(blank).success).toBe(false)
  })
})
