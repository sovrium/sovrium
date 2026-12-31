/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Reusable seed data for design-system scene specs.
 *
 * Why this file exists: the scene specs lock the rendered appearance of realistic composed scenes
 * — forms with populated values, data tables with rows, calendars with events, dashboards with
 * KPIs. Snapshots only stay stable when the input data is committed and shared across scenes.
 * Defining each dataset ONCE here and referencing it from many scene pages keeps the visual
 * baselines deterministic, consistent across categories, and trivially auditable (a v1-token drift
 * produces a visible diff against the same data).
 *
 * Which scenes use what:
 *
 * - forms: `users`. Forms scenes render the user's name + email in default-value previews.
 * - data: `tasks`, `events`, `kpis`, `products`, `metrics`. Data scenes need populated rows,
 *   scheduled events, KPI deltas, time-series chart points, and gallery images.
 * - navigation: `navItems`, a stable list of routes each navigation surface (sidebar, top-bar,
 *   breadcrumb, tabs) composes against.
 * - layouts: the auth/empty/error scenes reuse `users` for sample identity; the app-shell scene
 *   reuses `users` + `navItems` + `kpis` to wire its sidebar, header avatar, and KPI grid.
 *
 * Architectural rules (DEC-025):
 *   1. No new schema primitives — datasets are plain TS structures consumed by
 *      the reference-app page builders.
 *   2. Stable values — IDs and content never change across runs so snapshots
 *      stay deterministic; append rows, never mutate existing ones.
 *
 * @see specs/design-system/fixtures/reference-app.ts
 * @see docs/user-stories/as-developer/design-system/scenes/index.md
 * @see docs/user-stories/decisions.md#DEC-025
 */

export const seedData = {
  /**
   * User dataset.
   *
   * Used by the forms scenes for default-value previews (name + email) and contact-form /
   * settings-form sample fields.
   */
  users: [
    { id: 'u1', name: 'Alice Doe', email: 'alice@example.com' },
    { id: 'u2', name: 'Bob Smith', email: 'bob@example.com' },
  ],

  /**
   * Task dataset.
   *
   * Used by the populated-data-table scene (20 rows + pagination indicator)
   * and kanban-board (3 columns of 5 cards grouped by status). Status enum
   * is `todo` / `in-progress` / `done`. Priority is `low` / `medium` / `high`.
   * 20 stable records — IDs and titles never change.
   */
  tasks: [
    {
      id: 't01',
      title: 'Draft launch announcement',
      status: 'todo',
      priority: 'high',
      owner: 'Alice Doe',
    },
    {
      id: 't02',
      title: 'Audit checkout flow',
      status: 'todo',
      priority: 'high',
      owner: 'Bob Smith',
    },
    {
      id: 't03',
      title: 'Update landing page copy',
      status: 'todo',
      priority: 'medium',
      owner: 'Alice Doe',
    },
    {
      id: 't04',
      title: 'Migrate analytics events',
      status: 'todo',
      priority: 'medium',
      owner: 'Bob Smith',
    },
    {
      id: 't05',
      title: 'Compress hero imagery',
      status: 'todo',
      priority: 'low',
      owner: 'Alice Doe',
    },
    {
      id: 't06',
      title: 'Refactor invoice generator',
      status: 'in-progress',
      priority: 'high',
      owner: 'Bob Smith',
    },
    {
      id: 't07',
      title: 'Wire SSO with Okta',
      status: 'in-progress',
      priority: 'high',
      owner: 'Alice Doe',
    },
    {
      id: 't08',
      title: 'Polish onboarding stepper',
      status: 'in-progress',
      priority: 'medium',
      owner: 'Bob Smith',
    },
    {
      id: 't09',
      title: 'Add CSV export endpoint',
      status: 'in-progress',
      priority: 'medium',
      owner: 'Alice Doe',
    },
    {
      id: 't10',
      title: 'Translate empty-state copy',
      status: 'in-progress',
      priority: 'low',
      owner: 'Bob Smith',
    },
    {
      id: 't11',
      title: 'Ship dark-mode toggle',
      status: 'done',
      priority: 'high',
      owner: 'Alice Doe',
    },
    {
      id: 't12',
      title: 'Add audit-log export',
      status: 'done',
      priority: 'high',
      owner: 'Bob Smith',
    },
    {
      id: 't13',
      title: 'Patch SAML edge case',
      status: 'done',
      priority: 'medium',
      owner: 'Alice Doe',
    },
    {
      id: 't14',
      title: 'Hire QA contractor',
      status: 'done',
      priority: 'medium',
      owner: 'Bob Smith',
    },
    {
      id: 't15',
      title: 'Update API rate limits',
      status: 'done',
      priority: 'low',
      owner: 'Alice Doe',
    },
    {
      id: 't16',
      title: 'Reset partner sandbox',
      status: 'todo',
      priority: 'low',
      owner: 'Bob Smith',
    },
    {
      id: 't17',
      title: 'Document webhook retries',
      status: 'todo',
      priority: 'low',
      owner: 'Alice Doe',
    },
    {
      id: 't18',
      title: 'Tune RAG eval prompts',
      status: 'in-progress',
      priority: 'medium',
      owner: 'Bob Smith',
    },
    {
      id: 't19',
      title: 'Cleanup deprecated routes',
      status: 'done',
      priority: 'low',
      owner: 'Alice Doe',
    },
    {
      id: 't20',
      title: 'Sync billing webhooks',
      status: 'done',
      priority: 'medium',
      owner: 'Bob Smith',
    },
  ],

  /**
   * Event dataset (calendar + timeline scenes).
   *
   * 14 stable events spanning one canonical week (Mon-Sun). Time strings are
   * `HH:MM` (24h). The `day` field is `mon`..`sun` to keep snapshots stable
   * across timezones — calendar scenes render the abstract week, not an
   * actual date. Used by both `calendar-with-events` and
   * `timeline-with-events` (subset).
   */
  events: [
    { id: 'e01', day: 'mon', time: '09:00', duration: 60, title: 'Team standup', kind: 'meeting' },
    { id: 'e02', day: 'mon', time: '11:30', duration: 30, title: 'Design review', kind: 'review' },
    {
      id: 'e03',
      day: 'mon',
      time: '14:00',
      duration: 90,
      title: 'Roadmap planning',
      kind: 'planning',
    },
    {
      id: 'e04',
      day: 'tue',
      time: '10:00',
      duration: 60,
      title: 'Customer call — Acme',
      kind: 'external',
    },
    { id: 'e05', day: 'tue', time: '15:30', duration: 30, title: '1:1 with Bob', kind: 'meeting' },
    {
      id: 'e06',
      day: 'wed',
      time: '09:30',
      duration: 45,
      title: 'Architecture sync',
      kind: 'meeting',
    },
    { id: 'e07', day: 'wed', time: '13:00', duration: 60, title: 'Lunch & learn', kind: 'social' },
    { id: 'e08', day: 'wed', time: '16:00', duration: 30, title: 'Sprint demo', kind: 'review' },
    {
      id: 'e09',
      day: 'thu',
      time: '10:00',
      duration: 60,
      title: 'Pricing workshop',
      kind: 'planning',
    },
    { id: 'e10', day: 'thu', time: '14:30', duration: 60, title: 'Hiring panel', kind: 'meeting' },
    { id: 'e11', day: 'fri', time: '09:00', duration: 30, title: 'Weekly retro', kind: 'review' },
    {
      id: 'e12',
      day: 'fri',
      time: '11:00',
      duration: 60,
      title: 'Strategy review',
      kind: 'planning',
    },
    {
      id: 'e13',
      day: 'sat',
      time: '10:00',
      duration: 120,
      title: 'Open-source office hours',
      kind: 'external',
    },
    {
      id: 'e14',
      day: 'sun',
      time: '18:00',
      duration: 60,
      title: 'On-call handoff',
      kind: 'meeting',
    },
  ],

  /**
   * KPI dataset (dashboard scene).
   *
   * 4 KPI cards with deltas. Each KPI carries a label, value (already
   * formatted for display), and a delta string (e.g. `+12.4%`). The `trend`
   * field is `up` / `down` / `flat` so the dashboard can render a
   * theme-aware arrow without parsing the delta string.
   */
  kpis: [
    {
      id: 'kpi-mrr',
      label: 'Monthly recurring revenue',
      value: '$48,210',
      delta: '+12.4%',
      trend: 'up',
    },
    { id: 'kpi-active', label: 'Active users (7d)', value: '3,142', delta: '+5.1%', trend: 'up' },
    { id: 'kpi-churn', label: 'Churn (90d)', value: '2.3%', delta: '-0.4%', trend: 'down' },
    { id: 'kpi-nps', label: 'NPS', value: '48', delta: '+0', trend: 'flat' },
  ],

  /**
   * Metric dataset (dashboard chart time series).
   *
   * 12 monthly data points (Jan-Dec) used by the dashboard's chart surface.
   * Stable absolute values keep the rendered chart geometry
   * snapshot-deterministic. Two series: `revenue` (kUSD) and `signups`
   * (count).
   */
  metrics: [
    { month: 'Jan', revenue: 32, signups: 120 },
    { month: 'Feb', revenue: 36, signups: 142 },
    { month: 'Mar', revenue: 39, signups: 155 },
    { month: 'Apr', revenue: 41, signups: 168 },
    { month: 'May', revenue: 43, signups: 184 },
    { month: 'Jun', revenue: 44, signups: 191 },
    { month: 'Jul', revenue: 45, signups: 198 },
    { month: 'Aug', revenue: 46, signups: 207 },
    { month: 'Sep', revenue: 47, signups: 216 },
    { month: 'Oct', revenue: 47, signups: 224 },
    { month: 'Nov', revenue: 48, signups: 235 },
    { month: 'Dec', revenue: 48, signups: 248 },
  ],

  /**
   * Product dataset (gallery-grid scene).
   *
   * 12 stable products with title + price + a theme-aware `tone` Tailwind
   * class (e.g. `bg-primary`, `bg-info-solid`) used as the image-placeholder
   * tint. Tones cycle through role tokens so the snapshot exercises every
   * solid theme color in light + dark mode — no inline style props, no
   * external assets (DEC-025).
   */
  products: [
    { id: 'p01', title: 'Aurora desk lamp', price: '$89', tone: 'bg-primary' },
    { id: 'p02', title: 'Linen throw blanket', price: '$129', tone: 'bg-info-solid' },
    { id: 'p03', title: 'Ceramic mug set (4)', price: '$48', tone: 'bg-success-solid' },
    { id: 'p04', title: 'Walnut coaster pack', price: '$24', tone: 'bg-warning-solid' },
    { id: 'p05', title: 'Cotton tote bag', price: '$32', tone: 'bg-destructive' },
    { id: 'p06', title: 'Wool felt notebook', price: '$22', tone: 'bg-primary' },
    { id: 'p07', title: 'Brass key ring', price: '$18', tone: 'bg-info-solid' },
    { id: 'p08', title: 'Linen apron', price: '$58', tone: 'bg-success-solid' },
    { id: 'p09', title: 'Glass carafe', price: '$36', tone: 'bg-destructive' },
    { id: 'p10', title: 'Marble cutting board', price: '$74', tone: 'bg-success-solid' },
    { id: 'p11', title: 'Oak picture frame', price: '$28', tone: 'bg-warning-solid' },
    { id: 'p12', title: 'Soy candle (lavender)', price: '$26', tone: 'bg-primary' },
  ],

  /**
   * Navigation-item dataset.
   *
   * 5 stable nav items used by the sidebar-app, header-with-search, and
   * tab-navigation scenes. Each entry carries a label + href + a string
   * `icon` key (rendered as a glyph by each surface — no schema primitive
   * for icons, DEC-025). Active state is owned by the rendering surface so
   * the same dataset can drive a vertical sidebar (active = `n1`) and a
   * horizontal tab bar (first tab active) without mutating the data.
   */
  navItems: [
    { id: 'n1', label: 'Dashboard', href: '/dashboard', icon: 'home' },
    { id: 'n2', label: 'Tasks', href: '/tasks', icon: 'check' },
    { id: 'n3', label: 'Calendar', href: '/calendar', icon: 'calendar' },
    { id: 'n4', label: 'Reports', href: '/reports', icon: 'chart' },
    { id: 'n5', label: 'Settings', href: '/settings', icon: 'gear' },
  ],
} as const

// Per-collection seed-row types. The fixture exports the full symmetric set (one per `seedData`
// collection) so spec authors can type-annotate seeded records.

/** @public Forward-prep fixture row type (symmetric seed-data set). */
export type SeedUser = (typeof seedData.users)[number]
/** @public Forward-prep fixture row type (symmetric seed-data set). */
export type SeedTask = (typeof seedData.tasks)[number]
/** @public Forward-prep fixture row type (symmetric seed-data set). */
export type SeedEvent = (typeof seedData.events)[number]
/** @public Forward-prep fixture row type (symmetric seed-data set). */
export type SeedKpi = (typeof seedData.kpis)[number]
/** @public Forward-prep fixture row type (symmetric seed-data set). */
export type SeedMetric = (typeof seedData.metrics)[number]
/** @public Forward-prep fixture row type (symmetric seed-data set). */
export type SeedProduct = (typeof seedData.products)[number]
export type SeedNavItem = (typeof seedData.navItems)[number]
