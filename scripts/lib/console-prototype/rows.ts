/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows a console endpoint answers in the prototype, for the boxes the page
 * export draws EMPTY: a container whose `dataSource: { system }` repeats its
 * children once per row (`repeaters.ts`). A specimen reads nothing of an
 * instance, so the export draws those boxes with no row at all — no account
 * header, no decision body, no token grid.
 *
 * Two sources, and the line between them is whether an instance holds the
 * answer:
 *
 * - the design-system reads are pure functions of the CONFIG (the console's
 *   own design system), so they are answered by the real read operation over
 *   the decoded console app — the token grid shows the console's real tokens
 *   with their real contrast ratios;
 * - every other read answers instance data (accounts, tables, templates,
 *   decisions), so it is answered by a fixed sample of the same fictional
 *   organisation `samples.ts` draws everywhere else.
 *
 * Deterministic: every row is a constant, and every date counts back from the
 * specimen instant.
 */

import { SPECIMEN_INSTANT } from '@/domain/models/app/pages/specimen-sample-service'
import { EMAILS } from './samples'

/** One row of an endpoint's answer. */
export type Row = Readonly<Record<string, unknown>>

/** An instant `hoursBack` hours before the specimen instant, as an API answers one. */
export const isoAt = (hoursBack: number): string =>
  new Date(SPECIMEN_INSTANT.getTime() - hoursBack * 3_600_000).toISOString()

/** The route parameter each page is drawn at: the sample row it opens. */
export const ROUTE_VALUES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'dashboard-data-user-account': { id: 'usr_jonas' },
  'dashboard-data-tables-table': { table: 'customers' },
  'dashboard-data-forms-form': { form: 'contact' },
  'dashboard-data-buckets-bucket': { bucket: 'uploads' },
  'dashboard-data-template-preview': { path: 'emails/welcome.html' },
  'dashboard-data-link-detail': { slug: 'spring-sale' },
  'dashboard-data-agents-agent': { agent: 'support' },
  'dashboard-data-automation-run': { id: 'run_4821' },
  'dashboard-changelog-release': { hash: 'a3f9c21' },
  'dashboard-decision': { id: 'ADR-003' },
  'design-system-component-detail': { name: 'stat-card' },
}

/** The address a page is drawn at: its path with each parameter set to its sample. */
export const drawPathOf = (page: string, path: string): string =>
  path
    .split('/')
    .map((segment) => {
      if (!segment.startsWith(':')) return segment
      const name = segment.slice(1).replace(/[*?+]$/, '')
      return ROUTE_VALUES[page]?.[name] ?? 'sample'
    })
    .join('/')

/** The account the user-account board opens: the person the users grid lists second. */
export const ACCOUNT: Row = {
  id: 'usr_jonas',
  name: 'Jonas Weber',
  email: EMAILS[1],
  role: 'member',
  roleLabel: 'Member',
  groups: ['support', 'billing'],
  groupLabels: 'Support, Billing',
  status: 'active',
  banned: false,
  emailVerified: true,
  createdAt: isoAt(24 * 58),
  lastSignInAt: isoAt(3),
  activeSessionCount: 2,
  twoFactorEnabled: true,
  signInMethodLabels: 'Email and password',
}

const ROLES: readonly Row[] = [
  { name: 'admin', label: 'Admin', description: 'Reads everything and runs the console.' },
  { name: 'member', label: 'Member', description: 'Reads and writes the tables they are granted.' },
  { name: 'viewer', label: 'Viewer', description: 'Reads the tables they are granted.' },
]

const GROUPS: readonly Row[] = [
  { name: 'sales', label: 'Sales' },
  { name: 'support', label: 'Support' },
  { name: 'billing', label: 'Billing' },
]

const TABLES: readonly Row[] = [
  {
    name: 'customers',
    label: 'Customers',
    description: 'The companies Acme invoices, and the people who sign for them.',
    recordCount: 128,
  },
  { name: 'invoices', label: 'Invoices', description: '', recordCount: 342 },
  {
    name: 'posts',
    label: 'Posts',
    description: 'Articles published on the blog.',
    recordCount: 27,
  },
]

const BUCKETS: readonly Row[] = [
  { name: 'system', label: 'System', description: '', public: false },
  {
    name: 'uploads',
    label: 'Uploads',
    description: 'Files people attach to customer records.',
    public: false,
  },
]

const TEMPLATES: readonly Row[] = [
  {
    path: 'emails/welcome.html',
    previewPath: 'emails/welcome.html',
    label: 'Welcome email',
    description: 'Sent when someone accepts an invitation.',
    rendersAs: 'html',
    usedBy: ['Welcome new members'],
  },
  {
    path: 'emails/invoice-reminder.html',
    previewPath: 'emails/invoice-reminder.html',
    label: 'Invoice reminder',
    description: 'Sent the day an invoice falls due.',
    rendersAs: 'html',
    usedBy: ['Nightly invoice sync'],
  },
  {
    path: 'documents/invoice.html',
    previewPath: 'documents/invoice.html',
    label: 'Invoice',
    description: 'The PDF attached to every invoice.',
    rendersAs: 'pdf',
    usedBy: [],
  },
]

const DECISIONS: readonly Row[] = [
  {
    id: 'ADR-001',
    title: 'One instance per customer',
    status: 'accepted',
    date: '2026-01-12',
    context: 'Each customer asks for its data to stay apart from every other.',
    decision: 'Run one instance and one database for each customer.',
    consequences: 'Upgrades roll out instance by instance.',
    deciders: ['Camille Martin'],
    supersedes: '',
    supersededBy: '',
    touches: ['engine › DATABASE_URL'],
  },
  {
    id: 'ADR-002',
    title: 'Invoices are numbered per year',
    status: 'superseded',
    date: '2026-02-03',
    context: 'Accounting asked for a sequence that restarts every January.',
    decision: 'Number invoices INV-<year>-<n>.',
    consequences: 'Old invoice numbers stay valid.',
    deciders: ['Camille Martin', 'Inès Duarte'],
    supersedes: '',
    supersededBy: 'ADR-003',
    touches: ['tables › invoices'],
  },
  {
    id: 'ADR-003',
    title: 'Keep the read model on SQLite',
    status: 'accepted',
    date: '2026-03-02',
    context: 'Reports read every invoice each night, and the instance runs on one small machine.',
    decision: 'Keep reports on the instance’s own SQLite file rather than a separate warehouse.',
    consequences: 'A report over more than a year of invoices is run on demand, not nightly.',
    deciders: ['Camille Martin', 'Jonas Weber'],
    supersedes: 'ADR-002',
    supersededBy: '',
    touches: ['engine › DATABASE_URL', 'tables › invoices'],
  },
]

const ENV: readonly Row[] = [
  {
    key: 'DATABASE_URL',
    required: true,
    isSet: true,
    source: 'env',
    usedBy: ['connections › Main database'],
    usedByPlaces: [{ kind: 'connection', noun: 'connection', words: 'connection Main database' }],
  },
  {
    key: 'SMTP_HOST',
    required: true,
    isSet: true,
    source: 'env',
    usedBy: ['automations › Welcome new members', 'webhooks › Invoice paid'],
    usedByPlaces: [
      { kind: 'automation', noun: 'automation', words: 'automation Welcome new members' },
      { kind: 'webhook', noun: 'webhook', words: 'webhook Invoice paid' },
    ],
  },
  {
    key: 'SMTP_PASSWORD',
    required: false,
    isSet: false,
    source: 'default',
    usedBy: ['actions › Send invoice', 'actions › Send reminder'],
    usedByPlaces: [
      { kind: 'action', noun: 'actions', words: 'action Send invoice' },
      { kind: 'action', noun: 'actions', words: 'action Send reminder' },
    ],
  },
]

const MCP_TOOLS: Readonly<Record<string, readonly Row[]>> = {
  table: [
    { name: 'acme_customers_list', description: 'List the records of Customers.' },
    { name: 'acme_customers_create', description: 'Create a record in Customers.' },
    { name: 'acme_invoices_list', description: 'List the records of Invoices.' },
  ],
  action: [{ name: 'acme_send_invoice', description: 'Send an invoice to its customer.' }],
  automation: [
    { name: 'acme_run_nightly_invoice_sync', description: 'Run Nightly invoice sync now.' },
  ],
}

const RELEASE: Readonly<Record<string, readonly Row[]>> = {
  schemaChanges: [
    { table: 'invoices', statement: 'CREATE TABLE invoices (id, number, customer, amount, due)' },
  ],
  engineMigrations: [{ folder: '20260301120000_add_invoice_index', statements: 2 }],
}

const ORGANISATION: Readonly<Record<string, readonly Row[]>> = {
  findings: [
    {
      severity: 'warning',
      kind: 'overlap',
      message: 'Viewer reads Invoices through two grants.',
      blastRadius: 2,
    },
  ],
  nodes: [
    {
      kind: 'role',
      label: 'Admin',
      detail: 'Every table',
      holds: 3,
      reaches: 3,
      writes: 3,
      duplicateRoutes: 0,
    },
    {
      kind: 'role',
      label: 'Member',
      detail: 'Customers, Posts',
      holds: 2,
      reaches: 2,
      writes: 2,
      duplicateRoutes: 0,
    },
    {
      kind: 'role',
      label: 'Viewer',
      detail: 'Invoices, Posts',
      holds: 2,
      reaches: 2,
      writes: 0,
      duplicateRoutes: 1,
    },
  ],
}

/** The sample rows of an instance read, by its path; `undefined` when the prototype has none. */
const instanceRows = (
  path: string,
  query: URLSearchParams,
  rowsKey: string
): readonly Row[] | undefined => {
  if (path === '/api/admin/users') return [ACCOUNT]
  if (path === '/api/admin/roles') return ROLES
  if (path === '/api/admin/groups') return GROUPS
  if (path === '/api/admin/tables/overview') return TABLES
  if (path === '/api/admin/buckets') return BUCKETS
  if (path === '/api/admin/templates') return TEMPLATES
  if (path === '/api/admin/decisions') return DECISIONS
  if (path === '/api/admin/env') return ENV
  if (path === '/api/admin/mcp/tools') return MCP_TOOLS[query.get('category') ?? ''] ?? []
  if (path === '/api/admin/organisation/graph') return ORGANISATION[rowsKey] ?? []
  if (path.startsWith('/api/admin/releases/')) return RELEASE[rowsKey] ?? []
  if (/^\/api\/admin\/forms\/[^/]+\/submissions$/.test(path))
    return [{ id: 'sub_204', status: 'received', submittedAt: isoAt(2) }]
  return undefined
}

/** A config read answered by the real read operation: its body, or `undefined` when it has none. */
export type ConfigRead = (
  path: string,
  query: Readonly<Record<string, string>>
) => Readonly<Record<string, unknown>> | undefined

/** What an endpoint answers in the prototype, as rows under `rowsKey`; unknown reads answer none. */
export const rowsOf = (
  endpoint: string,
  rowsKey: string,
  configRead: ConfigRead | undefined
): readonly Row[] => {
  const url = new URL(endpoint, 'https://prototype.invalid')
  const path = decodeURIComponent(url.pathname)
  const own = instanceRows(path, url.searchParams, rowsKey)
  if (own !== undefined) return own
  const body = configRead?.(path, Object.fromEntries(url.searchParams))
  const rows = body?.[rowsKey]
  return Array.isArray(rows) ? (rows as readonly Row[]) : []
}
