/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The prototype's sample data: what a board shows where the export drew a
 * bound value as its field name (`[automationLabel]`), an island as its empty
 * state, or a route parameter as `1`.
 *
 * Deterministic: every value is a pure function of the page, the field name and
 * a row index, and every date counts back from the specimen instant the export
 * drew at, so a rebuild is byte-identical. Realistic, never real: one fictional
 * organisation (`acme.example`, a reserved domain) and its operators.
 *
 * A PROTOTYPE-LAYER substitution only. The config holds expressions, the export
 * draws their names, and the import reads neither back from a bound node, so
 * replacing that text changes nothing the round trip compares (`board.ts`).
 */

import { SPECIMEN_INSTANT } from '@/domain/models/app/pages/specimen-sample-service'

/** Who the prototype is signed in as. */
export const IDENTITY = {
  name: 'Camille Martin',
  email: 'camille.martin@acme.example',
  roleLabel: 'Admin',
} as const

const PEOPLE = ['Camille Martin', 'Jonas Weber', 'Inès Duarte', 'Malik Okafor', 'Sofia Rossi']
export const EMAILS = PEOPLE.map(
  (name) =>
    `${name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(' ', '.')}@acme.example`
)
const LABELS = [
  'Nightly invoice sync',
  'Welcome email',
  'Lead scoring',
  'Weekly digest',
  'CRM import',
]
const STATUSES = ['succeeded', 'failed', 'running', 'succeeded', 'skipped']

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const pad = (n: number): string => String(n).padStart(2, '0')

/** A date `hoursBack` hours before the specimen instant, as the console prints one. */
export const sampleDate = (hoursBack: number): string => {
  const at = new Date(SPECIMEN_INSTANT.getTime() - hoursBack * 3_600_000)
  return `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()}, ${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}`
}

const pick = <T>(list: readonly T[], i: number): T => list[i % list.length] as T

const JSON_SAMPLES = [
  '{\n  "record": {\n    "id": 128,\n    "customer": "Jonas Weber",\n    "amount": 1840,\n    "status": "due"\n  }\n}',
  '{\n  "to": "jonas.weber@acme.example",\n  "subject": "Your invoice INV-0128"\n}',
  '{\n  "messageId": "<a3f9c21@acme.example>",\n  "accepted": 1\n}',
]

/** Title-case words of a field name: `usedBy` → `Used by`. */
const words = (field: string): string => {
  const spaced = field
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/** One field rule: does the (lower-cased, last) field name match, and the value at row `i`. */
type Rule = readonly [RegExp, (i: number, name: string) => string]

const RULES: readonly Rule[] = [
  [/email/, (i) => pick(EMAILS, i)],
  // the `<thing>Label` fields: each names a thing of its own kind, never an automation
  [/^filename$/, (i) => pick(FILE_NAMES, i)],
  [/^record_?labels$/, (i) => pick(['Acme Corp, Globex', 'All records', 'INV-0128'], i)],
  [/^recordlabel$/, (i) => pick(['INV-0128', 'Acme Corp', 'INV-0127'], i)],
  [/^bucketlabel$/, (i) => pick(['Uploads', 'System', 'Uploads'], i)],
  [/^tablelabel$/, (i) => pick(['Invoices', 'Customers', 'Customers'], i)],
  [/^fieldlabel$/, (i) => pick(['Attachment', 'Logo', 'Contract'], i)],
  [/^enginelabel$/, (i) => pick(['0.45.0', '0.44.0', '0.44.0'], i)],
  [/^enginemigrationslabel$/, (i) => pick(['1 applied', '—', '—'], i)],
  [/^stepslabel$/, (i) => pick(['3 of 3', '2 of 3', '1 of 1'], i)],
  [/^pausedlabel$/, (i) => pick(['—', `Since ${sampleDate(30)}`, '—'], i)],
  [/^fromlabel$/, (i) => pick(['Admin', 'Member', 'Viewer'], i)],
  [/^tolabel$/, (i) => pick(['Customers', 'Invoices', 'Posts'], i)],
  [/^ops$/, (i) => pick(['Read, write', 'Read', 'Read'], i)],
  // each `{{todo.<name>}}` an automation still holds, read as `step · placeholder`
  [/^placeholders$/, (i) => pick(['—', 'notifyChannel · webhookUrl', '—'], i)],
  [/^usedby$/, (i) => pick(['Nightly invoice sync', 'CRM import', '—'], i)],
  [/^lasterror$/, (i) => pick(['—', 'Token expired', '401 Unauthorized'], i)],
  [/^triggers$/, (i) => pick(['Record created', 'Every day at 02:00', 'Webhook'], i)],
  [/^touches$/, (i) => pick(['engine › DATABASE_URL', 'tables › invoices', '—'], i)],
  [/^supersededby$/, (i) => pick(['—', 'ADR-003', '—'], i)],
  [/^resource$/, (i) => pick(['customers', 'invoices', 'posts'], i)],
  [/^op$/, (i) => pick(['read', 'update', 'read'], i)],
  [/^field$/, (i) => pick(['email', 'amount', 'body'], i)],
  [/^percentage$/, (i) => pick(['62%', '31%', '7%'], i)],
  [/^event_name$/, (i) => pick(['signup', 'checkout', 'newsletter_subscribe'], i)],
  [/^event_type$/, (i) => pick(['custom', 'link_click', 'pageview'], i)],
  [/^action$/, (i) => pick(['Signed in', 'Updated a record', 'Changed a role'], i)],
  [/^timestamp$/, (i) => sampleDate(i * 5 + 1)],
  [/^number$/, () => '2'],
  [/^attempt$/, (i) => pick(['1', '2', '1'], i)],
  [/^table_slug$/, (i) => pick(['customers', 'invoices', 'posts'], i)],
  [/^storage$/, () => 'local'],
  [/^aiprovider$/, () => 'ollama'],
  [/^submitter$/, (i) => pick(PEOPLE, i + 1)],
  [
    /^answerspreview$/,
    (i) =>
      pick(
        [
          'Question about invoices · We were billed twice in March',
          'Partnership · We would like to resell your service',
          'Support · The export button does nothing',
        ],
        i
      ),
  ],
  [
    /^(name|username|bootedby|author|owner|user|invitedby|inviter|fullname|displayname)$/,
    (i) => pick(PEOPLE, i),
  ],
  [/^role(label)?$/, (i) => pick(['Admin', 'Member', 'Viewer'], i)],
  [/duration/, (i) => pick(['1.2 s', '340 ms', '4.8 s'], i)],
  [/(trigger|triggerlabel)$/, (i) => pick(['Record created', 'Every day at 02:00', 'Webhook'], i)],
  [/toollabels$/, () => 'Search records, Send email'],
  [/(automation)?(label|title|automationname)$/, (i) => pick(LABELS, i)],
  [/^status$/, (i) => pick(STATUSES, i)],
  [/^level$/, (i) => pick(['info', 'warn', 'error'], i)],
  [/(at|date|day|period|time|since|expires|created|updated)$/, (i) => sampleDate(i * 5 + 1)],
  [/(bytes|size)$/, (i) => pick(['2.4 MB', '312 KB', '18.1 MB'], i)],
  [/(rate|percent|ratio)$/, (i) => pick(['98.4%', '91.2%', '76.0%'], i)],
  [
    /(count|total|items|unset|pending|banned|teams|added|removed|attempt|runs|views|visitors|sessions|clicks|bounces)$/,
    (i, name) => String(pick([1284, 342, 96, 27, 12, 8], i + (name.length % 4))),
  ],
  [
    /(referrer|domain|host)$/,
    (i) => pick(['google.com', 'news.ycombinator.com', 'linkedin.com'], i),
  ],
  [/^(utmsource|source)$/, (i) => pick(['newsletter', 'linkedin', 'google'], i)],
  [/(campaign)$/, (i) => pick(['spring-sale', 'launch-week', 'webinar'], i)],
  [/(medium)$/, (i) => pick(['email', 'social', 'cpc'], i)],
  [/(browser)$/, (i) => pick(['Firefox', 'Safari', 'Chrome'], i)],
  [/^(os|platform)$/, (i) => pick(['macOS', 'Linux', 'iOS'], i)],
  [/(device)$/, (i) => pick(['Desktop', 'Mobile', 'Tablet'], i)],
  [/(country)$/, (i) => pick(['France', 'Germany', 'Belgium'], i)],
  [/(groups|grouplabels)$/, (i) => pick(['Sales', 'Support, Billing', '—'], i)],
  [/^(triggerdata|input|output|data|payload|body)$/, (i) => pick(JSON_SAMPLES, i)],
  [
    /^error$/,
    (i) =>
      pick(
        [
          'Connection refused by smtp.acme.example:587 after 3 attempts.',
          'Timed out after 30 s waiting for the CRM.',
        ],
        i
      ),
  ],
  [
    /^message$/,
    (i) =>
      pick(['Sent 1 email to jonas.weber@acme.example', 'Retrying in 30 s', 'Step finished'], i),
  ],
  [/(hash|sha|commit)$/, (i) => pick(['a3f9c21', '9be04d7', '51c0e8a'], i)],
  [/^engine/, (i) => pick(['0.40.0', '0.39.1'], i)],
  [/(until|from|starts|ends)$/, (i) => sampleDate(-24 * (i + 3))],
  [
    /(destination|target)$/,
    (i) => pick(['https://acme.example/spring', 'https://acme.example/blog/launch-week'], i),
  ],
  [/^version$/, (i) => pick(['0.40.0', '0.39.1'], i)],
  [/origin$/, () => 'https://ops.acme.example'],
  [
    /(url|href|link)$/,
    (i) => pick(['https://acme.example/spring', 'https://acme.example/blog'], i),
  ],
  [/slug$/, (i) => pick(['spring-sale', 'newsletter', 'webinar'], i)],
  [/path$/, (i) => pick(['/', '/pricing', '/blog/launch-week'], i)],
  [/(model)$/, () => 'llama3.1:8b'],
  [/(table|tablename)$/, (i) => pick(['posts', 'customers', 'invoices'], i)],
  [/(id|key)$/, (i) => String(128 + i)],
  [/^(summary|description|detail|subtitle)$/, () => 'Added the Invoices table and its automation.'],
  [
    /detail$/,
    (i) => pick(['SMTP_PASSWORD', '2 waiting since yesterday', '1 role reaches a table twice'], i),
  ],
]

/** Column samples a page's grid reads where the field name alone says too little. */
const GRID_SAMPLES: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  'dashboard-config-env': {
    key: [
      'DATABASE_URL',
      'SMTP_PASSWORD',
      'AI_PROVIDER',
      'STORAGE_PROVIDER',
      'SMTP_HOST',
      'APP_URL',
    ],
    // the grid draws the places as a count by kind (DEC-1689)
    usedByPlaces: [
      '1 connection',
      '2 automations',
      '1 agent',
      '1 bucket',
      '1 automation, 1 webhook',
      '3 actions',
    ],
  },
  'dashboard-data-connections': {
    name: ['Google Workspace', 'Stripe', 'HubSpot'],
    label: ['Google Workspace', 'Stripe', 'HubSpot'],
  },
  // the records of Customers, the table the records board opens
  'dashboard-data-tables-table': {
    name: ['Acme Corp', 'Globex', 'Initech', 'Umbrella', 'Hooli', 'Stark Industries'],
    email: [
      'billing@acme.example',
      'accounts@globex.example',
      'finance@initech.example',
      'ap@umbrella.example',
      'billing@hooli.example',
      'pay@stark.example',
    ],
    status: ['Active', 'Active', 'Lead', 'Active', 'Churned', 'Lead'],
  },
  // signing requests: a flow is named in the config, a record is its table and id
  'dashboard-data-signatures': {
    flow: ['employment_contract', 'supplier_agreement', 'employment_contract'],
    record: ['contracts · 12', 'agreements · 4', 'contracts · 11'],
    signers: [
      'Jonas Weber: signed · Camille Martin: sent',
      'Inès Duarte: sent',
      'Malik Okafor: signed · Sofia Rossi: signed',
    ],
  },
  // one request: its signers, then the evidence log in sequence order
  'dashboard-data-signature-request': {
    verifiedBy: ['email', 'email, sms', '—'],
    seq: ['1', '2', '3', '4'],
    signer: ['Jonas Weber', 'Jonas Weber', 'Camille Martin', 'Camille Martin'],
  },
}

/**
 * A realistic value for a field, at row `i` — the page's own sample first, then
 * the field rules — and whether no sample knew the field, so the value is only
 * its name and a number (`Used by 1`). Every field a board draws has a sample;
 * the test suite holds that over every board.
 */
export const sampleOf = (
  field: string,
  i = 0,
  page?: string,
  grid?: string
): { readonly value: string; readonly fallback: boolean } => {
  const own = grid === undefined ? undefined : GRID_COLUMNS[grid]?.[field]
  if (own !== undefined) return { value: pick(own, i), fallback: false }
  const column = page === undefined ? undefined : GRID_SAMPLES[page]?.[field]
  if (column !== undefined) return { value: pick(column, i), fallback: false }
  const record = page === undefined ? undefined : PAGE_RECORDS[page]
  const value = record?.[field]
  if (value !== undefined && (typeof value !== 'object' || value === null))
    return { value: String(value), fallback: false }
  const last = (field.split('.').at(-1) ?? field).toLowerCase()
  const rule = RULES.find(([pattern]) => pattern.test(last))
  return rule
    ? { value: rule[1](i, last), fallback: false }
    : { value: `${words(field.split('.').at(-1) ?? field)} ${i + 1}`, fallback: true }
}

/** A realistic value for a field, at row `i` (see {@link sampleOf}). */
export const sampleValue = (field: string, i = 0, page?: string, grid?: string): string =>
  sampleOf(field, i, page, grid).value

/** How many sample rows a grid draws, where its sample is a fixed set rather than a page of rows. */
export const GRID_ROWS: Readonly<Record<string, number>> = { Props: 2 }

/** Column samples of one grid, keyed by its accessible name, where a field means different things per grid. */
const GRID_COLUMNS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  'Device types': { name: ['Desktop', 'Mobile', 'Tablet'] },
  Devices: { name: ['Desktop', 'Mobile', 'Tablet'] },
  Browsers: { name: ['Chrome', 'Safari', 'Firefox'] },
  'Operating systems': { name: ['macOS', 'Windows', 'iOS'] },
  'Storage consumers': { name: ['invoices', 'uploads', 'customers'] },
  'Eco levers': {
    name: ['ECO_IMAGE_FORMAT', 'ECO_AI_PROVIDER_PRECEDENCE', 'ECO_DESIGN_LAYER'],
    effective: ['avif', 'local-first', 'on'],
  },
  'Click log': { event_type: ['link_click'] },
  'Decision register': {
    id: ['ADR-001', 'ADR-002', 'ADR-003'],
    title: [
      'One instance per customer',
      'Invoices are numbered per year',
      'Keep the read model on SQLite',
    ],
    supersededBy: ['—', 'ADR-003', '—'],
  },
  'Glossary register': {
    text: ['Customer', 'Deal', 'Won'],
    meaning: [
      'A company that has bought from us at least once.',
      'A sale we are working on with one customer.',
      'A deal counts as won only once the customer has signed.',
    ],
    standsFor: ['the customers table', 'the deals table', 'deals.stage = won'],
    avoid: ['Client', 'Opportunity', 'Closed'],
    kind: ['term', 'term', 'rule'],
  },
  Breakpoints: {
    leaf: ['sm', 'md', 'lg', 'xl', '2xl'],
    value: ['40rem', '48rem', '64rem', '80rem', '96rem'],
  },
  Zones: { pattern: ['/', '/blog/*', '/_admin/*'], zone: ['marketing', 'content', 'console'] },
  'Pending invitations': {
    email: ['malik.okafor@acme.example', 'sofia.rossi@acme.example', 'lea.morel@acme.example'],
    status: ['Pending', 'Pending', 'Expired'],
  },
  'Link catalog': {
    title: ['Spring sale', 'Launch week post', 'Webinar sign-up'],
    shortUrl: [
      'https://acme.example/l/spring-sale',
      'https://acme.example/l/launch-week',
      'https://acme.example/l/webinar',
    ],
    destination: [
      'https://acme.example/spring',
      'https://acme.example/blog/launch-week',
      'https://acme.example/webinar',
    ],
  },
  Props: { prop: ['label', 'value'], type: ['text', 'text'], sample: ['Overdue', '€4,820'] },
  'Link definition': {
    title: ['Spring sale'],
    shortUrl: ['https://acme.example/l/spring-sale'],
    destination: ['https://acme.example/spring'],
  },
  'Declared narrowings of a grant': {
    detail: ['Only the email column', 'Rows the caller owns', 'Only the body column'],
  },
}

/** A KPI's sample value, in its format. */
export const sampleKpi = (
  path: string,
  format: string | undefined,
  i: number,
  label?: string
): string => {
  const own = KPI_SAMPLES[`${label ?? ''}|${path}`] ?? KPI_SAMPLES[path]
  if (own !== undefined) return own
  const n = pick([1284, 342, 27, 96, 4820, 18], i)
  if (format === 'percent' || /rate|percent/i.test(path))
    return pick(['98.4%', '91.2%', '76.0%'], i)
  // one bucket's files (the six sample files add up to it), then every bucket together
  if (format === 'bytes' || /bytes|size/i.test(path))
    return /^(totals?|storage)\./i.test(path) ? '312 MB' : '41.6 MB'
  if (format === 'duration' || /duration/i.test(path)) return pick(['1.2 s', '340 ms'], i)
  return n.toLocaleString('en-US')
}

/**
 * Each KPI's sample, by the value it reads (`label|path` where one path backs
 * two cards): typed by what it counts and consistent across boards — the
 * three automations the catalogue lists, a success rate that is 1 − failures
 * ÷ runs (46 of 48), the 48 accounts both the Overview and Users count, the
 * three roles, the six pages the changelog counts.
 */
const KPI_SAMPLES: Readonly<Record<string, string>> = {
  'totals.automations': '3',
  'totals.runs_24h': '48',
  'totals.failures_24h': '2',
  'totals.success_rate': '95.8%',
  totalCount: '128',
  completionRate: '91.2%',
  'summary.pageViews': '1,284',
  'Scans|summary.pageViews': '96',
  'summary.uniqueVisitors': '342',
  'summary.sessions': '418',
  total: '3',
  'Last graded response': 'B',
  'ecoIndexHeader.graded': '1,284',
  'ecoIndexHeader.meanBytes': '184 KB',
  'pageCache.hitRate': '86.4%',
  'pageCache.bytes': '12.4 MB',
  'runtime.rssBytes': '148 MB',
  'runtime.cpuSeconds': '42 s',
  'runtime.uptimeSeconds': '6 d 4 h',
  'totals.users': '48',
  'totals.active_24h': '12',
  'totals.new_in_period': '2',
  'nodes.length': '9',
  'edges.length': '14',
  'users.total': '48',
  pageCount: '6',
}

/**
 * Each page's `$record`, as the loaded happy path reads it: the values its
 * visibility gates and its bound text read. A field a page does not list falls
 * back to {@link sampleValue}.
 */
export const PAGE_RECORDS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  'dashboard-overview': {
    attentionItems: 3,
    failedRuns: 2,
    variablesUnset: 1,
    variablesUnsetDetail: 'SMTP_PASSWORD',
    tokensExpired: 0,
    invitationsPending: 2,
    invitationsPendingDetail: 'Oldest sent 2 days ago',
    recentSubmissions: 5,
    findingsCount: 1,
    findingsDetail: 'One role reaches a table it should not',
    // An up-to-date instance: neither release row is drawn.
    securityAlerts: 0,
    securityAlertsDetail: 'GHSA-r7q2-4m8x-9vfc (high), fixed in the newest release',
    updateAvailable: 0,
    updateAvailableDetail: 'A newer release is out',
    releaseStatus: 'up-to-date',
    usersBanned: 1,
    teams: 3,
    // The word after each tile count, as the attention read inflects it.
    tablesNoun: 'tables',
    fieldsNoun: 'fields',
    automationsNoun: 'automations',
    formsNoun: 'forms',
    agentsNoun: 'agents',
    bucketsNoun: 'buckets',
    pagesNoun: 'pages',
    linksNoun: 'links',
    rolesNoun: 'roles',
    teamsNoun: 'teams',
    bannedNoun: 'banned',
    database: 'sqlite',
    storage: 'local',
    aiProvider: 'ollama',
    uptimeMs: 3 * 24 * 60 * 60 * 1000 + 4 * 60 * 60 * 1000,
    health: 'healthy',
    databaseHealth: 'healthy',
    storageHealth: 'healthy',
    aiProviderHealth: 'healthy',
  },
  'dashboard-data-forms-form': {
    label: 'Contact us',
    description: 'Questions sent from the contact page.',
  },
  'dashboard-data-buckets-bucket': {
    label: 'Uploads',
    description: 'Files people attach to customer records.',
  },
  'dashboard-data-buckets-system': { label: 'System' },
  'dashboard-config-env': { requiredUnset: [] },
  'dashboard-api-docs': {
    apiKeysEnabled: true,
    tableCount: 4,
    exampleTable: 'customers',
    exampleTableLabel: 'Customers',
  },
  'dashboard-mcp-docs': {
    mcpToolCount: 11,
    mcpToolCountAutomation: 2,
    mcpToolCountTable: 9,
    oauthApplicationType: 'native',
  },
  'dashboard-changelog': {
    startsLabel: sampleDate(24 * 9),
    declarationCount: 23,
    tableCount: 4,
    pageCount: 6,
    formCount: 2,
    automationCount: 3,
    agentCount: 1,
    bucketCount: 2,
    connectionCount: 1,
  },
  'dashboard-changelog-release': {
    version: '0.40.0',
    configHash: 'a3f9c21',
    previousConfigHash: '9be04d7',
    engineVersion: '0.40.0',
    previousEngineVersion: '0.39.1',
    engineMigrations: ['0042_add_invoice_index'],
    schemaChanges: ['tables.invoices'],
    previousUnavailable: false,
    summary: 'Added the Invoices table and its reminder automation.',
    added: 12,
    removed: 3,
    bootedAt: sampleDate(26),
    bootedBy: 'Camille Martin',
  },
  'dashboard-organisation': {
    degraded: [],
    edges: ['admin → customers'],
    exceptions: ['viewer reads invoices'],
    findings: ['role overlap'],
    findingsCount: 2,
  },
  // a run that failed at its second step (the `defect` variant: stopped by Sovrium itself)
  'dashboard-data-automation-run': {
    id: 'run_4821',
    automationLabel: 'Nightly invoice sync',
    automationName: 'nightly-invoice-sync',
    status: 'Failed',
    'status.raw': 'failed',
    failureKind: 'step',
    triggerLabel: 'Every day at 02:00',
    startedAt: sampleDate(8),
    completedAt: sampleDate(8),
    durationLabel: '4.8 s',
    durationMs: '4.8 s',
    attempt: 2,
    label: 'Send the invoice email',
    number: 2,
    error: 'Connection refused by smtp.acme.example:587 after 3 attempts.',
    recordId: 128,
    recordLabel: 'INV-0128',
    recordTable: 'invoices',
    failedStep: { connectionLabel: 'SMTP' },
    steps: [
      {
        index: 1,
        label: 'Find invoices due today',
        status: 'Succeeded',
        'status.raw': 'completed',
        durationMs: '120 ms',
        input: { date: '2026-03-12' },
        output: { invoices: ['INV-0126', 'INV-0127', 'INV-0128'] },
        logs: [{ level: 'info', message: 'Found 3 invoices due today' }],
      },
      {
        index: 2,
        label: 'Send the invoice email',
        status: 'Failed',
        'status.raw': 'failed',
        durationMs: '4.6 s',
        error: 'Connection refused by smtp.acme.example:587 after 3 attempts.',
        input: { to: 'billing@acme.example', subject: 'Your invoice INV-0128' },
        logs: [
          { level: 'warn', message: 'Retrying in 30 s' },
          { level: 'error', message: 'Connection refused by smtp.acme.example:587' },
        ],
      },
      {
        index: 3,
        label: 'Mark them as sent',
        status: 'Skipped',
        'status.raw': 'skipped',
        durationMs: '—',
        logs: [],
      },
    ],
  },
  'dashboard-data-agents-agent': {
    label: 'Support agent',
    conversationCount: 18,
    model: 'llama3.1:8b',
    toolLabels: 'Search records, Send email',
  },
  'dashboard-data-agents-system': {
    label: 'System agent',
    conversationCount: 42,
    model: 'llama3.1:8b',
    toolLabels: 'Read config, Search records',
  },
  'dashboard-data-link-detail': {
    source: 'db',
    state: 'active',
    title: 'Spring sale',
    slug: 'spring-sale',
  },
  'dashboard-data-signature-request': { flow: 'employment_contract' },
  'dashboard-data-template-preview': {
    path: 'emails/welcome.html',
    rendersAs: 'html',
    usedSampleData: true,
  },
  'dashboard-data-templates': { templates: ['emails/welcome.html'] },
  'design-system-brand': { declared: true },
  'design-system-foundations': { darkDeclared: true },
  'design-system-components': {
    total: 12,
    cardCount: 3,
    dataViewCount: 2,
    formCount: 2,
    navigationCount: 3,
    pageSectionCount: 2,
  },
  'design-system-overview': { total: 12 },
  'design-system-voice': { total: 5 },
  'dashboard-accept-invitation': {
    invitation: {
      status: 'pending',
      inviter: { name: 'Camille Martin' },
      workspace: 'Acme',
      role: { label: 'Member', isAdminTier: 'false' },
      email: 'jonas.weber@acme.example',
      expiresAt: sampleDate(-72),
    },
  },
}

/** One sample a page can be drawn on, and what it changes in the page's record. */
export interface PageVariant {
  readonly key: string
  readonly label: string
  readonly record: Readonly<Record<string, unknown>>
  /** What the sample does not draw: an element by `#id` (with the field it sits in), or by `[data-slot=x]`. */
  readonly hides?: readonly string[]
}

/**
 * The pages whose loaded state has more than one shape live draws — a run that
 * failed at a step or was stopped by Sovrium, an invitation to an admin or a
 * member — each offered by a control of its own in the prototype bar. The
 * first option is the page's {@link PAGE_RECORDS} record as written.
 */
export const PAGE_VARIANTS: Readonly<
  Record<string, { readonly label: string; readonly options: readonly PageVariant[] }>
> = {
  'dashboard-data-automation-run': {
    label: 'Run',
    options: [
      { key: 'step', label: 'Failed at a step', record: {} },
      { key: 'defect', label: 'Internal error', record: { failureKind: 'defect' } },
    ],
  },
  'dashboard-accept-invitation': {
    label: 'Invitation',
    options: [
      { key: 'member', label: 'As a member', record: {} },
      {
        key: 'admin',
        label: 'As an admin',
        record: { invitation: { role: { label: 'Admin', isAdminTier: 'true' } } },
      },
    ],
  },
  // the Sovrium Cloud sign-in is drawn only where the app declares that provider
  'dashboard-login': {
    label: 'Sign-in',
    options: [
      { key: 'cloud', label: 'With Sovrium Cloud', record: {} },
      {
        key: 'email',
        label: 'Email only',
        record: {},
        hides: ['#admin-cloud-sign-in', '[data-slot=field-separator]'],
      },
    ],
  },
}

/** A page's record with one of its variants applied (one level deep, as a variant names whole fields). */
export const variantRecordOf = (
  record: Readonly<Record<string, unknown>>,
  variant: PageVariant | undefined
): Readonly<Record<string, unknown>> =>
  variant === undefined
    ? record
    : Object.fromEntries(
        [...new Set([...Object.keys(record), ...Object.keys(variant.record)])].map((field) => {
          const base = record[field]
          const over = variant.record[field]
          const merged =
            over !== null &&
            typeof over === 'object' &&
            !Array.isArray(over) &&
            typeof base === 'object'
              ? { ...(base as object), ...(over as object) }
              : (over ?? base)
          return [field, merged]
        })
      )

/**
 * The same record with no data: every list empty and every count zero, which
 * is what the console's own `isEmpty` / `eq 0` branches test for.
 */
export const emptyRecordOf = (
  record: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    Object.entries(record).map(([field, value]) => [
      field,
      Array.isArray(value) ? [] : typeof value === 'number' ? 0 : value,
    ])
  )

/** What a page's route parameter names, where the export drew it as `1`. */
export const CRUMB_LABELS: Readonly<Record<string, string>> = {
  'dashboard-data-tables-table': 'Customers',
  'dashboard-data-forms-form': 'Contact us',
  'dashboard-data-buckets-bucket': 'Uploads',
  'dashboard-data-user-account': 'jonas.weber@acme.example',
  'dashboard-data-link-detail': 'Spring sale',
  'dashboard-data-template-preview': 'emails/welcome.html',
  'dashboard-data-agents-agent': 'Support agent',
  'dashboard-changelog-release': 'a3f9c21',
  'dashboard-decision': 'Keep the read model on SQLite',
  'design-system-component-detail': 'stat-card',
  'dashboard-data-automation-run': 'Nightly invoice sync',
  'dashboard-data-signature-request': 'employment_contract',
}

/**
 * The index pages the live console never shows while their feature is
 * declared: it redirects them to their first child, and so do the
 * prototype's links.
 */
export const INDEX_CHILD: Readonly<Record<string, string>> = {
  'dashboard-data-tables': 'dashboard-data-tables-table',
  'dashboard-data-forms': 'dashboard-data-forms-form',
  'dashboard-data-buckets': 'dashboard-data-buckets-system',
  'dashboard-data-agents': 'dashboard-data-agents-system',
}

/** The children a sidebar entry lists from its endpoint, keyed by the page they open. */
export const NAV_CHILDREN: Readonly<Record<string, readonly string[]>> = {
  'dashboard-data-tables-table': ['Customers', 'Invoices', 'Posts'],
  'dashboard-data-forms-form': ['Contact us', 'Newsletter'],
  'dashboard-data-buckets-bucket': ['System', 'Uploads'],
  'dashboard-data-agents-agent': ['System agent', 'Support agent'],
}

/** The columns a record grid shows when the console names none (its table is a route parameter). */
export const RECORD_COLUMNS: readonly (readonly [string, string])[] = [
  ['name', 'Name'],
  ['email', 'Email'],
  ['status', 'Status'],
  ['createdAt', 'Created'],
]

/** Sample rows a list, gallery or conversation island draws in the loaded view. */
export const LIST_TITLES: Readonly<Record<string, readonly string[]>> = {
  '/api/admin/forms': ['Contact us', 'Newsletter', 'Event registration'],
  '/api/admin/agents': ['System agent', 'Support agent'],
  '/api/admin/buckets': ['System', 'Uploads'],
  '/api/admin/tables/overview': [
    'Customers · 128 records',
    'Invoices · 342 records',
    'Posts · 27 records',
  ],
}
export const FILE_NAMES = ['invoice-0128.pdf', 'logo.png', 'team-photo.jpg', 'contract.docx']
export const CONVERSATIONS = [
  ['Jonas Weber', 'Which invoices are overdue this week?'],
  ['Inès Duarte', 'Draft a reply to the Acme renewal request'],
  ['Malik Okafor', 'Summarise yesterday’s failed runs'],
] as const
export const API_KEYS = [
  ['Reporting export', 'sk_live_…a3f9', 'Last used 2 hours ago'],
  ['Zapier', 'sk_live_…51c0', 'Never used'],
] as const
