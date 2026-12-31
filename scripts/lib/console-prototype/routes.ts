/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The console's routes, whole-page empty states and icons, as the prototype
 * transform (`board.ts`) needs them: a console href becomes a link to the board
 * that draws that page, and a page with a whole-page empty state gets one.
 *
 * `ROUTES` restates the console's path for each preset page. It is a TABLE the
 * transform reads, not a second router: a page the table misses keeps the href
 * the export gave it, and the board's build report says so.
 */

import { esc } from './html'

/**
 * A page's whole-page empty state (what + why + the next action), for the pages
 * whose export draws none of its own: the index pages, and API keys. A page
 * whose config has an empty branch (`isEmpty`, `eq 0`) shows that branch instead.
 */
export const PAGE_EMPTY: Record<string, [string, string?, string?]> = {
  'dashboard-data-tables': [
    'admin.tables.empty.heading',
    'admin.tables.empty.body',
    'admin.tables.empty.hint',
  ],
  'dashboard-data-forms': [
    'admin.forms.empty.heading',
    'admin.forms.empty.body',
    'admin.forms.empty.hint',
  ],
  'dashboard-data-buckets': ['admin.buckets.none'],
  'dashboard-data-agents': ['admin.agents.none'],
  'dashboard-api-keys': ['sovrium.apiKeys.empty', 'sovrium.apiKeys.emptyBody'],
}

// ─── routes: the console's pages, path → page ──────────────────────────────

export const ROUTES: [string, string][] = [
  ['dashboard-overview', '/'],
  ['dashboard-profile', '/profile'],
  ['dashboard-gdpr', '/gdpr'],
  ['dashboard-api-keys', '/api-keys'],
  ['dashboard-config-env', '/env'],
  ['dashboard-decisions', '/decisions'],
  ['dashboard-decision', '/decisions/:id'],
  ['dashboard-api-docs', '/api'],
  ['dashboard-mcp-docs', '/mcp'],
  ['dashboard-changelog', '/changelog'],
  ['dashboard-changelog-release', '/changelog/:hash'],
  ['dashboard-organisation', '/organisation'],
  ['dashboard-data-users', '/users'],
  ['dashboard-data-user-account', '/users/:email'],
  ['dashboard-data-pages', '/analytics'],
  ['dashboard-data-automations', '/runs'],
  ['dashboard-data-automation-run', '/runs/:id'],
  ['dashboard-data-tables', '/records'],
  ['dashboard-data-tables-table', '/records/:table'],
  ['dashboard-data-forms', '/submissions'],
  ['dashboard-data-forms-form', '/submissions/:form'],
  ['dashboard-data-buckets', '/files'],
  ['dashboard-data-buckets-system', '/files/system'],
  ['dashboard-data-buckets-bucket', '/files/:bucket'],
  ['dashboard-data-templates', '/templates'],
  ['dashboard-data-template-preview', '/templates/:path*'],
  ['dashboard-data-agents', '/conversations'],
  ['dashboard-data-agents-system', '/conversations/system'],
  ['dashboard-data-agents-agent', '/conversations/:agent'],
  ['dashboard-data-links', '/links'],
  ['dashboard-data-link-detail', '/links/:slug'],
  ['dashboard-data-connections', '/connections'],
  ['design-system-overview', '/design-system'],
  ['design-system-foundations', '/design-system/foundations'],
  ['design-system-brand', '/design-system/brand'],
  ['design-system-voice', '/design-system/voice'],
  ['design-system-components', '/design-system/components'],
  ['design-system-component-detail', '/design-system/components/:name'],
  ['dashboard-login', '/login'],
  ['dashboard-forgot-password', '/forgot-password'],
  ['dashboard-reset-password', '/reset-password'],
  ['dashboard-accept-invitation', '/accept-invitation'],
  ['dashboard-not-found', '/404'],
]
export const matchRoute = (path: string): string | undefined => {
  const clean = path.replace(/[?#].*$/, '').replace(/\/+$/, '') || '/'
  const exact = ROUTES.find(([, p]) => p === clean)
  if (exact) return exact[0]
  const segs = clean.split('/')
  for (const [page, pattern] of ROUTES) {
    const ps = pattern.split('/')
    const rest = ps.at(-1)?.endsWith('*')
    if (!rest && ps.length !== segs.length) continue
    if (rest && segs.length < ps.length) continue
    if (ps.every((s, i) => s.startsWith(':') || s === segs[i])) return page
  }
  return undefined
}

// ─── icons (lucide, stroke) ────────────────────────────────────────────────

const svg = (body: string, extra = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra}>${body}</svg>`
export const ICON = {
  more: svg(
    '<circle cx="12" cy="12" r="1"></circle><circle cx="19" cy="12" r="1"></circle><circle cx="5" cy="12" r="1"></circle>'
  ),
  x: svg('<path d="M18 6 6 18"></path><path d="m6 6 12 12"></path>'),
  search: svg('<path d="m21 21-4.34-4.34"></path><circle cx="11" cy="11" r="8"></circle>'),
  alert: svg(
    '<circle cx="12" cy="12" r="10"></circle><line x1="12" x2="12" y1="8" y2="12"></line><line x1="12" x2="12.01" y1="16" y2="16"></line>'
  ),
  inbox: svg(
    '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"></polyline><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"></path>'
  ),
  lock: svg(
    '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path>'
  ),
  check: svg('<circle cx="12" cy="12" r="10"></circle><path d="m9 12 2 2 4-4"></path>'),
  file: svg(
    '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"></path><path d="M14 2v4a2 2 0 0 0 2 2h4"></path>'
  ),
  moon: svg('<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"></path>'),
  up: svg('<path d="m18 15-6-6-6 6"></path>', ' data-dir="asc"'),
  down: svg('<path d="m6 9 6 6 6-6"></path>', ' data-dir="desc"'),
  both: svg('<path d="m7 15 5 5 5-5"></path><path d="m7 9 5-5 5 5"></path>', ' data-dir="both"'),
}
export const iconNodeSvg = (nodes: unknown): string => {
  if (!Array.isArray(nodes)) return ''
  const body = nodes
    .map(
      ([tag, attrs]: [string, Record<string, string>]) =>
        `<${tag}${Object.entries(attrs)
          .filter(([k]) => k !== 'key')
          .map(([k, v]) => ` ${k}="${esc(String(v))}"`)
          .join('')}></${tag}>`
    )
    .join('')
  return svg(body)
}
