/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The slug-tier rows of the E2E spec mapping: one row per feature-slug source
 * directory, naming the spec tier that exercises it. Pure data, split out of
 * `spec-mapping-service.ts` (which spreads it into `SOURCE_TO_SPEC_RULES`) so the
 * service stays under its frozen file-size ceiling.
 */

/** Spec tiers named more than once in {@link SLUG_TIER_ROWS}. */
const T = {
  admin: 'specs/admin/**/*.spec.ts',
  ai: 'specs/ai/**/*.spec.ts',
  analytics: 'specs/analytics/**/*.spec.ts',
  auth: 'specs/authentication/**/*.spec.ts',
  automations: 'specs/automations/**/*.spec.ts',
  browser: 'specs/automations/actions/browser/**/*.spec.ts',
  buckets: 'specs/buckets/**/*.spec.ts',
  connections: 'specs/automations/connections/**/*.spec.ts',
  forms: 'specs/forms/**/*.spec.ts',
  mcp: 'specs/ai/mcp/**/*.spec.ts',
  pages: 'specs/pages/**/*.spec.ts',
  realtime: 'specs/records-api/real-time-subscriptions/**/*.spec.ts',
  records: 'specs/records-api/**/*.spec.ts',
  signatures: 'specs/signatures/**/*.spec.ts',
  tables: 'specs/tables/**/*.spec.ts',
  users: 'specs/user-management/**/*.spec.ts',
} as const

const SEED_SPECS = [
  'specs/cli/seeding-data.spec.ts',
  'specs/cli/commands/seed.spec.ts',
  'specs/templates/**/*.spec.ts',
] as const

/** The six specs of one organisation's records kept from another's. */
const ORGANIZATION_SPECS = 'specs/tables/permissions/organization-*.spec.ts'

/** The console's organisation pages, whose specs share one office (`_joiners-office.ts`). */
const ORGANIZATION_STAFF_SURFACES = [
  'specs/admin/organizations/customer-organizations.spec.ts',
  'specs/admin/console/dashboard/customer-organizations.spec.ts',
  'specs/admin/console/dashboard/records-organization.spec.ts',
]

/** The three spec files of the `postgres` block's SQL (DEC-1557). */
const DB_FUNCTIONS = 'specs/tables/table-advanced/database-functions.spec.ts'
const DB_TRIGGERS = 'specs/tables/table-advanced/database-triggers.spec.ts'
const DB_SECRETS = 'specs/tables/table-advanced/database-secrets.spec.ts'

/**
 * One row: a source pattern, the spec globs it selects and, optionally, spec
 * FILES it pins. A pinned file ranks ahead of every glob result, so it survives
 * the cap. It is what a row needs when its file sits inside a tier an EARLIER
 * rule already globs (`specs/tables/**` for all of `infrastructure/database/`):
 * the selection keeps a spec in the group that reached it first, so a glob row
 * here would leave it ranked among a hundred others. A pinned file that does
 * not exist is dropped silently; `spec-mapping-slug-tiers.test.ts` asserts each one.
 */
type SlugTierRow = readonly [RegExp, readonly string[], (readonly string[])?]

/**
 * Feature-slug directory -> the spec tier of that feature. Read by the rule
 * table of `spec-mapping-service.ts`; see the SLUG TABLE note there for why it exists.
 */
export const SLUG_TIER_ROWS: readonly SlugTierRow[] = [
  // ── application/use-cases/<slug>/ ──
  // Account self-service (export, erasure) lives in the `auth` slug; its tier is `account`.
  [/^src\/application\/use-cases\/auth\/account\.ts$/, ['specs/account/**/*.spec.ts']],
  // Activity programs back the record history AND the console's activity feed.
  [
    /^src\/application\/use-cases\/activity\//,
    ['specs/records-api/record-history/**/*.spec.ts', T.admin],
  ],
  [/^src\/application\/use-cases\/agents\//, ['specs/ai/agents/**/*.spec.ts']],
  [/^src\/application\/use-cases\/ai\//, [T.ai]],
  // Computed AI field refinement: its specs are table field-type specs.
  [
    /^src\/application\/use-cases\/ai\/(?:enqueue-refinement|refine-field|status-projection)(?:\.test)?\.ts$/,
    [T.tables],
  ],
  [/^src\/application\/use-cases\/analytics\//, [T.analytics]],
  // Signature capture: the signing flows, the inline pad route and form answers.
  [
    /^src\/application\/use-cases\/signatures\//,
    [T.signatures, 'specs/pages/form-controls/signature-pad.spec.ts', 'specs/forms/fields.spec.ts'],
  ],
  [/^src\/application\/use-cases\/auth\//, [T.auth, T.users]],
  [/^src\/application\/use-cases\/automations\//, [T.automations]],
  [/^src\/application\/use-cases\/buckets\//, [T.buckets]],
  // The MCP server's store reads, moved out of its routes (ADR-072 thin routes).
  [/^src\/application\/use-cases\/mcp\//, [T.mcp]],
  // Attachments are bucket files referenced from attachment fields.
  [
    /^src\/application\/use-cases\/buckets\/(?:attachment-fields|enrich-attachment-metadata|errors|upload-inline-attachments|validate-attachment-(?:constraints|references))(?:\.test)?\.ts$/,
    ['specs/tables/field-types/**/*.spec.ts'],
  ],
  [/^src\/application\/use-cases\/connections\//, [T.connections]],
  // The design-system catalogue, kit and page exports are read through the console.
  [/^src\/application\/use-cases\/design\//, [T.admin]],
  [/^src\/application\/use-cases\/forms\//, [T.forms]],
  [/^src\/application\/use-cases\/links\//, ['specs/links/**/*.spec.ts']],
  // The page data plan's runner: it runs on every page render that names planned
  // reads, so its tier is the data-loading one, not the whole pages tier.
  [/^src\/application\/use-cases\/pages\//, ['specs/pages/data-loading/**/*.spec.ts']],
  [/^src\/application\/use-cases\/seed\//, SEED_SPECS],
  [
    /^src\/application\/use-cases\/search\//,
    ['specs/pages/command-search/**/*.spec.ts', 'specs/pages/public-search/**/*.spec.ts'],
  ],
  [/^src\/application\/use-cases\/tables\//, [T.tables, T.records]],
  // Favourites and recent records are read by the console's data navigation.
  [/^src\/application\/use-cases\/tables\/user-entity-lists\.ts$/, [T.admin]],

  // ── application/ports/services/ a single feature consumes ──
  // `application/ports/` is CORE, but these files sit in `NARROWER_THAN_CORE`
  // (`scripts/lib/e2e-selection.ts`): each port has the consumers named here and no other,
  // so its change reaches their tiers, not the suite.
  // The console's read host: the console's read operations and the MCP admin reads.
  [/^src\/application\/ports\/services\/admin-read-host\.ts$/, [T.admin, T.mcp]],
  // The instance signing secret: read by the record call-room name only (`use-cases/tables`).
  [/^src\/application\/ports\/services\/auth-secret\.ts$/, [T.tables, T.records]],
  // The resized-image cache: the bucket image variants.
  [/^src\/application\/ports\/services\/image-variant-cache\.ts$/, [T.buckets]],
  // Closing a user's live sockets: the auth use-cases and routes, over the realtime tier.
  [/^src\/application\/ports\/services\/live-connections\.ts$/, [T.auth, T.users, T.realtime]],

  // ── cli, docs, library ──
  // `start` and the modules it imports are CORE (every spec server is `start`)
  // and classified before this row is read; every other verb has its spec here.
  [/^src\/cli\/commands\//, ['specs/cli/**/*.spec.ts']],
  [
    /^src\/docs\/sections\//,
    ['specs/cli/docs-command.spec.ts', 'specs/admin/console/dashboard/developer-docs.spec.ts'],
  ],
  [
    /^src\/library\//,
    ['specs/cli/commands/library*.spec.ts', 'specs/cli/library-catalogue.spec.ts'],
  ],
  // `sovrium import`'s canonical models, mapping tables and report schema (ADR-022 A14)
  // are exercised by the import verb's own specs.
  [/^src\/domain\/models\/import\//, ['specs/cli/import/**/*.spec.ts']],
  // The public config types, shipped as `sovrium.d.ts`, which `sovrium init`
  // writes. The `@packaging` authoring spec is left out: naming it would retire
  // the `specs/infrastructure` entry of UNMAPPED_SPEC_TREES on one
  // never-selected file.
  [/^src\/domain\/models\/config-types\//, ['specs/cli/init-command.spec.ts']],

  // ── domain/models/app/<property>/ the segment table does not cover ──
  // `badge` is the "built with" badge pages render.
  [/^src\/domain\/models\/app\/badge\//, [T.pages]],
  [/^src\/domain\/models\/app\/(?:decisions|system-sources)\//, [T.admin]],
  [
    /^src\/domain\/models\/app\/palette\//,
    ['specs/design-system/**/*.spec.ts', 'specs/theming/**/*.spec.ts'],
  ],
  [/^src\/domain\/models\/seed\//, SEED_SPECS],
  // The `signatures` property (native e-signature): its config, signers and
  // validation. A row here rather than in the service's segment table, which sits
  // at its frozen size ceiling; the effect is the same segment rule.
  [/^src\/domain\/models\/app\/signatures\//, [T.signatures]],
  // The installable app: its manifest beside the favicons, its offline shell.
  [
    /^src\/domain\/models\/app\/install\//,
    ['specs/pages/meta/install.spec.ts', 'specs/pages/meta/favicons.spec.ts'],
  ],

  // ── domain/models/api/<slug>/ — the wire contracts of each endpoint ──
  // A route group whose URL segment is not a slug lives inside its slug
  // (`API_ROUTE_FOLDS`, eslint/layout.ts); its rows come BEFORE the slug's row.
  [/^src\/domain\/models\/api\/auth\/account\//, ['specs/account/**/*.spec.ts']],
  [
    /^src\/domain\/models\/api\/activity\//,
    ['specs/records-api/record-history/**/*.spec.ts', T.admin],
  ],
  // The user directory a `user` field reads, with the presence facts it carries.
  [
    /^src\/domain\/models\/api\/admin\/user-directory(?:\.test)?\.ts$/,
    ['specs/records-api/real-time-subscriptions/presence-awareness.spec.ts', T.users],
  ],
  // `admin/active-scope` is read by the console's scope switcher.
  [/^src\/domain\/models\/api\/admin\//, [T.admin]],
  [/^src\/domain\/models\/api\/(?:agents|ai)\//, [T.ai]],
  // The typed config edit operations: no `/api/` route serves them (ADR-041),
  // so their tiers are the two transports that do — `sovrium op` and the
  // owner's AI editor (ADR-092).
  // Two desktop wire contracts sit beside them, each with a frozen vectors file
  // (`*-vectors.json`, also read by the desktop's Rust contract test): those
  // select the transports that carry their frames, never the edit operations.
  [
    /^src\/domain\/models\/api\/config\/(?!builder-channel|desktop-session)/,
    ['specs/cli/commands/op.spec.ts', 'specs/ai/edit-operations.spec.ts'],
  ],
  // The builder's channel: `sovrium assist` speaks it, the window's panel draws it.
  [
    /^src\/domain\/models\/api\/config\/builder-channel(?:-vectors\.json|\.ts)$/,
    ['specs/cli/commands/assist.spec.ts', 'specs/desktop/edit-live.spec.ts'],
  ],
  // The app pane's sign-in: the engine's endpoint, and the window that asks for it.
  [
    /^src\/domain\/models\/api\/config\/desktop-session(?:-vectors\.json|\.ts)$/,
    ['specs/authentication/desktop-session.spec.ts', 'specs/desktop/app-pane-sign-in.spec.ts'],
  ],
  [/^src\/domain\/models\/api\/analytics\//, [T.analytics]],
  [/^src\/domain\/models\/api\/auth\//, [T.auth, T.users]],
  [
    /^src\/domain\/models\/api\/automations\/notifications(?:\.test)?\.ts$/,
    ['specs/automations/actions/notification.spec.ts'],
  ],
  [/^src\/domain\/models\/api\/automations\//, [T.automations]],
  // What the ⌘K palette of an app finds: its search endpoint and its palette.
  [
    /^src\/domain\/models\/api\/search\//,
    ['specs/pages/command-search/**/*.spec.ts', 'specs/pages/navigation/command-palette-*.spec.ts'],
  ],
  [/^src\/domain\/models\/api\/connections\//, [T.connections]],
  [/^src\/domain\/models\/api\/forms\//, [T.forms]],
  [/^src\/domain\/models\/api\/server\//, ['specs/api/**/*.spec.ts']],
  [/^src\/domain\/models\/api\/realtime\//, [T.realtime]],
  // The signing endpoints: request, challenge, sign, decline, evidence, export, erasure.
  [/^src\/domain\/models\/api\/signatures\//, [T.signatures]],
  // The signature-pad value a `signature` field carries on the records API; rules
  // accumulate, so the `tables/` row below still adds its two tiers.
  [
    /^src\/domain\/models\/api\/tables\/signatures(?:\.test)?\.ts$/,
    ['specs/pages/form-controls/signature-pad.spec.ts'],
  ],
  [/^src\/domain\/models\/api\/tables\//, [T.tables, T.records]],

  // ── infrastructure/<area>/ — the former INFRASTRUCTURE_DIRS_WITHOUT_SPECS ──
  [/^src\/infrastructure\/ai\//, [T.ai]],
  [/^src\/infrastructure\/analytics\//, [T.analytics]],
  [/^src\/infrastructure\/audit-log\//, ['specs/admin/audit-log/**/*.spec.ts']],
  [/^src\/infrastructure\/automations\//, [T.automations]],
  [/^src\/infrastructure\/browser\//, [T.browser]],
  [/^src\/infrastructure\/computer\//, ['specs/automations/actions/computer/**/*.spec.ts']],
  [/^src\/infrastructure\/connections\//, [T.connections]],
  // `export/webview-lifecycle.ts` is the Chrome lifecycle documents AND the browser driver run on.
  [
    /^src\/infrastructure\/export\//,
    [
      'specs/pages/data-components/csv-import-export/**/*.spec.ts',
      'specs/account/data-export.spec.ts',
      'specs/automations/actions/document/**/*.spec.ts',
      T.browser,
    ],
  ],
  // Used by `sovrium init` to copy a scaffold.
  [
    /^src\/infrastructure\/filesystem\//,
    ['specs/cli/commands/init*.spec.ts', 'specs/cli/init-command.spec.ts'],
  ],
  [/^src\/infrastructure\/forms\//, [T.forms]],
  [/^src\/infrastructure\/markdown\//, [T.pages]],
  [/^src\/infrastructure\/realtime\//, [T.realtime, 'specs/pages/data-components/**/*.spec.ts']],
  [
    /^src\/infrastructure\/scheduling\//,
    ['specs/automations/triggers/**/*.spec.ts', 'specs/admin/notifications/**/*.spec.ts'],
  ],
  [
    /^src\/infrastructure\/search\//,
    [
      'specs/pages/public-search/**/*.spec.ts',
      'specs/pages/search/**/*.spec.ts',
      'specs/records-api/filtering-sorting/**/*.spec.ts',
    ],
  ],
  [/^src\/(?:infrastructure\/storage|domain\/models\/api\/buckets)\//, [T.buckets]],
  // Handlebars helpers render automation action templates.
  [/^src\/infrastructure\/templates\//, [T.automations]],
  [
    /^src\/infrastructure\/webhooks\//,
    ['specs/tables/table-webhooks/**/*.spec.ts', 'specs/automations/triggers/**/*.spec.ts'],
  ],

  // ── presentation ──
  // The typed RPC client is island code.
  [/^src\/presentation\/api\/client\.ts$/, [T.pages]],
  // The signing routes: request status, the signing link's session, sign, decline, evidence.
  [/^src\/presentation\/api\/signatures\//, [T.signatures]],

  // ── the SQL of the tables: formulas, lookups, the schema itself ──
  // Every template started and seeded on SQLite and PostgreSQL. Its first run found
  // templates PostgreSQL refused, for faults in these three directories. Costs about 30 s.
  [
    /^src\/infrastructure\/database\/(?:formula|lookup|schema)\//,
    [],
    ['specs/templates/catalogue-on-both-databases.spec.ts'],
  ],

  // ── the `postgres` block's SQL: database functions and triggers (DEC-1557) ──
  // Pinned, not globbed (see `SlugTierRow`). The segment table already gives
  // `models/app/postgres/` the `table-advanced.spec.ts` file, and rules accumulate.
  [/^src\/domain\/models\/app\/postgres\/functions\//, [], [DB_FUNCTIONS]],
  [/^src\/domain\/models\/app\/postgres\/triggers\//, [], [DB_TRIGGERS]],
  [/^src\/domain\/models\/app\/postgres\/secrets\//, [], [DB_SECRETS]],
  // The block's own files (`postgres.ts`, its validation, the type kinds) hold all three.
  [/^src\/domain\/models\/app\/postgres\/[^/]+$/, [], [DB_FUNCTIONS, DB_TRIGGERS, DB_SECRETS]],
  // A trigger is built from the function helpers (role, context, fence, clear),
  // so both prefixes select both files. A secret reaches SQL through both: the
  // guard's end function empties it, and a function call is handed it.
  [
    /^src\/infrastructure\/database\/schema\/postgres-(?:functions|triggers)-/,
    [],
    [DB_FUNCTIONS, DB_TRIGGERS, DB_SECRETS],
  ],
  [
    /^src\/infrastructure\/database\/repositories\/tables\/database-function-/,
    [],
    [DB_FUNCTIONS, DB_SECRETS],
  ],
  [
    /^src\/application\/use-cases\/tables\/call-database-function-program\.ts$/,
    [],
    [DB_FUNCTIONS, DB_SECRETS],
  ],
  [/^src\/domain\/models\/app\/tables\/function-reach-service(?:\.test)?\.ts$/, [], [DB_FUNCTIONS]],
  [
    /^src\/presentation\/api\/tables\/(?:database-function-routes|openapi-database-functions)\.ts$/,
    [],
    [DB_FUNCTIONS],
  ],
  // The write a trigger runs inside: the engine-write marker the guard reads, the
  // two listeners whose payloads a trigger must not forge, the formula backfill
  // that turns user triggers off, and the records path that turns a trigger's
  // `RAISE` (P0001) into a 400 and any other failure inside it into a 500.
  [
    /^src\/infrastructure\/database\/(?:engine-write|ai-compute-listener|ai-knowledge-listener|formula\/formula-trigger-generators)(?:\.test)?\.ts$/,
    [],
    [DB_TRIGGERS],
  ],
  [
    /^src\/(?:infrastructure\/database\/table-queries\/statement\/error-handling|domain\/errors\/driver-failure)(?:\.test)?\.ts$/,
    [],
    [DB_TRIGGERS],
  ],
  // A database secret's own path: which secrets a role is handed, the service a
  // records write carries them in, the SQL that sets them, the route gate.
  [
    /^src\/(?:application\/use-cases\/tables\/database-secret-settings|application\/ports\/contracts\/trigger-secrets|infrastructure\/database\/secret-settings|presentation\/api\/tables\/trigger-secrets-gate)(?:\.test)?\.ts$/,
    [],
    [DB_SECRETS],
  ],
  // Where the secrets ride: the request runner that provides them, the two
  // write transactions that stamp them, the background fork that drops them.
  [
    /^src\/(?:infrastructure\/server\/run-request-effect|infrastructure\/webhooks\/webhook-outbox-queries|application\/use-cases\/automations\/tracked-background)(?:\.test)?\.ts$/,
    [],
    [DB_SECRETS],
  ],

  // ── desktop/ — the desktop shell's front end (ADR-092 A2) ──
  // `specs/desktop/` drives the window's front end in Chromium with its IPC
  // mocked (`specs/fixtures/desktop-shell.ts`): it builds `desktop/` with Vite,
  // so the views, the bridge, the copy, both HTML entries and the Vite config
  // and plugins are what it exercises. The Rust side (`src-tauri/`) is mocked
  // away, so it selects nothing here; it is proved by its own build workflow.
  [/^desktop\/(?:src\/|[a-z-]+\.html$|vite[a-z.-]*\.ts$)/, ['specs/desktop/**/*.spec.ts']],

  // ── specs/ — the helpers the specs of customer organisations share ──
  // A helper is no spec, so a change to one alone selected nothing. These five
  // are named because one property, no organisation sees another's records, is
  // asserted through them; the test beside this file holds each row to the
  // specs that import it. Every other helper under `specs/` still selects
  // nothing (`docs/architecture/e2e-scope.md`, "Picking the domain"). The
  // registry `organization-doors.ts` is absent on purpose: no spec imports it.
  [/^specs\/tables\/permissions\/_organization-[a-z-]+\.ts$/, [ORGANIZATION_SPECS]],
  [
    /^specs\/helpers\/two-organizations\.ts$/,
    [
      ORGANIZATION_SPECS,
      ...ORGANIZATION_STAFF_SURFACES,
      'specs/account/organization-closing.spec.ts',
      'specs/account/organization-lifecycle.spec.ts',
      'specs/authentication/tenant-organizations.spec.ts',
      'specs/automations/instance-automations.spec.ts',
      'specs/pages/organizations/*.spec.ts',
      'specs/tables/unique-constraints.spec.ts',
    ],
  ],
  [
    /^specs\/authentication\/_organizations\.ts$/,
    [
      'specs/admin/organizations/customer-organizations.spec.ts',
      'specs/authentication/device-*.spec.ts',
      'specs/authentication/organization-*.spec.ts',
      'specs/authentication/scoped-api-keys.spec.ts',
      'specs/authentication/tenant-organizations.spec.ts',
      'specs/authentication/groups/admin-api-for-group-management.spec.ts',
      'specs/authentication/groups/group-based-table-permissions.spec.ts',
      'specs/authentication/oauth-server/consent-screen.spec.ts',
      'specs/pages/organizations/switcher.spec.ts',
      'specs/tables/permissions/organization-key.spec.ts',
    ],
  ],
  [/^specs\/admin\/organizations\/_joiners-office\.ts$/, ORGANIZATION_STAFF_SURFACES],
  [
    /^specs\/pages\/organizations\/_larkfield\.ts$/,
    [
      'specs/authentication/device-approval-page.spec.ts',
      'specs/authentication/organization-*.spec.ts',
      'specs/pages/organizations/*.spec.ts',
    ],
  ],
]
