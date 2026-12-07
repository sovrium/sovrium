/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// The Developers trio: `/api`, `/mcp`, `/changelog`.
//
// A fourth area file for the reason `app.ts` gives about the split generally.
// The measured table of which slots resolve a `$t:` token lives in `console.ts`
// and is not repeated here.
//
// ─── WHAT DELIBERATELY STAYS A LITERAL ON THESE THREE PAGES ────────────────
//
// The code samples. Every `curl`, every `fetch`, every JSON block is a
// TRANSCRIPT of a command the reader is about to paste, so translating it would
// break it — and even the comment line inside a sample stays with its sample,
// because a half-translated snippet is worse than an English one. That is the
// same rule the website's docs zone follows for its fences.
//
// The three surfaces also carry the console's flatest vocabulary — "Data",
// "Actions", "Automations", "Tables", "Pages" — which are the operator's own
// nouns rather than the console's (BRAND §6: they chose those words). They are
// keyed anyway: a French console writes "Tableaux" and "Pages", and leaving a
// noun literal because it happens to be short is how a table ends up half
// migrated.

export default {
  // ── API (`/api`) ────────────────────────────────────────────────────────
  'admin.api.heading': 'API',
  'admin.api.blurb':
    'Your app exposes a REST API generated from its config. Each table becomes a set of CRUD endpoints. Here are the essentials to get started, plus the full interactive reference.',
  'admin.api.access.heading': 'Access',
  'admin.api.baseUrl.heading': 'Base URL',
  'admin.api.auth.heading': 'Authentication',
  'admin.api.auth.blurb':
    'Better Auth session (login cookie). A request sent from this browser, signed in as an administrator, is authenticated automatically.',
  'admin.api.keys.heading': 'API keys',
  'admin.api.keys.blurb':
    'A script has no browser session. Give it a long-lived key instead and send it in the x-api-key header.',
  'admin.api.keys.link': 'Manage keys',
  // The Keys tab on an instance that declared no `auth.apiKeys`. Every endpoint
  // behind the manager 404s there, so the honest answer names the capability
  // and where it is turned on — which is a config file, not a control here.
  'admin.api.examples.heading': 'Request examples',
  'admin.api.examples.note':
    'The verb and path are enough; the interactive reference details the parameters, request bodies, and responses for each endpoint.',
  // The example lines for an app with tables. Each call has its comment on the
  // line above it, so the calls line up whatever the table names, and the
  // comment names the table by its label (`label` per row of the folded list,
  // `exampleTableLabel` for the single calls) while the path keeps its name.
  'admin.api.examples.httpList': '# List “$record.label”\nGET  /api/tables/$record.name/records',
  'admin.api.examples.httpCreate':
    '# Create a record in “$record.exampleTableLabel”\nPOST /api/tables/$record.exampleTable/records',
  'admin.api.examples.curlListComment':
    '# List “$record.exampleTableLabel” (this browser’s admin session authenticates the call)',
  'admin.api.examples.jsListComment':
    '// List “$record.exampleTableLabel” from this browser (the session cookie is included)',
  // The table-less example lines. Each one holds no `$record`, so the whole
  // line can live in the catalogue and follow the reader's language.
  'admin.api.examples.httpListAny':
    'GET  /api/tables/{table}/records      # List a table’s records',
  'admin.api.examples.httpCreateAny': 'POST /api/tables/{table}/records      # Create a record',
  'admin.api.examples.curlListAnyComment':
    '# List a table’s records (this browser’s admin session authenticates the call)',
  'admin.api.examples.jsListAnyComment':
    '// List a table’s records from this browser (the session cookie is included)',
  'admin.api.createUser.heading': 'Create user',
  'admin.api.createUser.blurb':
    'Create an account through Better Auth’s admin API, or through the MCP server. Set a strong password; the person changes it after signing in.',
  'admin.api.createUser.comment': '# POST /api/auth/admin/create-user — create an account',
  'admin.api.reference.heading': 'Interactive reference',
  'admin.api.reference.blurb':
    'Browse every endpoint, try requests, and read the schemas in the interactive reference (Scalar).',
  'admin.api.reference.link': 'Open the interactive reference',

  // ── MCP (`/mcp`) ────────────────────────────────────────────────────────
  'admin.mcp.heading': 'MCP',
  'admin.mcp.blurb':
    'Connect an AI client, such as Claude or Cursor, to this app over MCP. It works through the tools listed at the bottom of this page.',
  // The "Connect Claude" card. The steps and the reach sentence show only with
  // MCP on; with it off the card says so and names the switch instead. The
  // public-address note shows only with MCP on; the roles line always shows.
  'admin.mcp.connect.heading': 'Connect Claude',
  'admin.mcp.connect.blurb':
    'Each person connects Claude to their own account. Give them this address.',
  'admin.mcp.connect.step1': 'In Claude, add a custom connector.',
  'admin.mcp.connect.step2': 'Paste this address as the connector’s URL.',
  'admin.mcp.connect.step3':
    'Sign in with your account on this app, choose what Claude may do, then click Allow.',
  'admin.mcp.connect.reach':
    'Claude then works as that person and reaches only what their account can. It only reads unless they choose Read and change.',
  'admin.mcp.connect.off.title': 'MCP is off on this app',
  'admin.mcp.connect.off.body':
    'Claude cannot connect yet. Set MCP_ENABLED=true and restart the app; the steps to connect appear here.',
  'admin.mcp.connect.baseUrl.title': 'Claude needs a public address',
  'admin.mcp.connect.baseUrl.body':
    'Claude reaches this app over the internet. Set BASE_URL to the app’s public https address and restart before anyone connects.',
  'admin.mcp.connect.roles':
    'A person’s AI client can do what their role can do. Review your roles before turning on MCP_ENABLED.',
  'admin.mcp.connect.network.title': 'Claude on the web may be refused',
  'admin.mcp.connect.network.body':
    'This app accepts its API only from the networks listed in networkAccess. Claude on the web, the desktop app and mobile call from Anthropic’s servers, so people can connect but every call is refused. Add the addresses Anthropic publishes for its servers to the rule, or use Claude Code from an allowed network.',
  'admin.mcp.clients.heading': 'Connected AI clients',
  'admin.mcp.clients.blurb':
    'Who connected which AI client to their account. Disconnecting ends that client’s access at once; the person can connect it again.',
  'admin.mcp.clients.col.account': 'Account',
  'admin.mcp.clients.col.client': 'Client',
  'admin.mcp.clients.col.access': 'Access',
  'admin.mcp.clients.access.read': 'Read only',
  'admin.mcp.clients.access.full': 'Read and change',
  'admin.mcp.clients.col.identifiedBy': 'Identified by',
  'admin.mcp.clients.col.connected': 'Connected',
  'admin.mcp.clients.col.lastUsed': 'Last used',
  'admin.mcp.clients.col.actions': 'Actions',
  'admin.mcp.clients.registered': 'Registered client, not verified',
  'admin.mcp.clients.never': 'Never',
  'admin.mcp.clients.empty': 'No one has connected an AI client yet.',
  'admin.mcp.clients.disconnect': 'Disconnect',
  'admin.mcp.clients.confirm.title': 'Disconnect $record.name from $record.account.email?',
  'admin.mcp.clients.confirm.body':
    'The client stops working for this account at once. The person can connect it again; to stop that, ban the account.',
  'admin.mcp.clients.disconnectFailed':
    'This client could not be disconnected. Reload the page and try again.',
  'admin.mcp.endpoint.filename': 'Endpoint',
  'admin.mcp.credential.heading': 'Issue a credential',
  'admin.mcp.credential.blurb':
    'Claude needs none of this. Register a client by hand only when it cannot sign in through a browser; for a script, an API key is simpler. Run the command signed in as an admin: “$SOVRIUM_SESSION” carries your login cookie, and without it the endpoint answers 401. The response returns a “client_id” and a “client_secret” to paste into that client.',
  'admin.mcp.credential.comment':
    '# POST /api/auth/oauth2/register — issue an MCP credential (RFC 7591)',
  'admin.mcp.credential.anonymous':
    'Some clients register themselves before anyone signs in. To let them, set “SOVRIUM_OAUTH_ANONYMOUS_CLIENT_REGISTRATION=true”: registration then accepts any caller, up to 20 per minute per IP, and those clients show as unverified on the consent screen. Claude doesn’t need this: it identifies itself by the address of its metadata document.',
  'admin.mcp.config.heading': 'Reference configuration',
  'admin.mcp.config.filename': 'MCP client config',
  'admin.mcp.config.blurb':
    'For a client that reads its servers from a config file. The endpoint is already set to this app’s address.',
  'admin.mcp.tools.heading': 'Available tools',
  'admin.mcp.tools.region': 'Available MCP tools',
  'admin.mcp.tools.data': 'Data',
  'admin.mcp.tools.automations': 'Automations',
  'admin.mcp.tools.empty': 'No tools exposed yet',
  'admin.mcp.tools.emptyHint':
    'This app has no table and no manual automation, so an AI client has nothing to use.',

  // ── Changelog (`/changelog`) ────────────────────────────────────────────
  //
  // The boot ledger, and — at `?view=current` — the configuration as booted.
  // The `admin.schema.*` block below is NOT dead: the current view is Schema's
  // body re-homed, and it keeps Schema's own words rather than paraphrasing
  // them one route over.
  'admin.changelog.heading': 'Changelog',
  'admin.changelog.blurb':
    'Every start this instance recorded, newest first, and what changed between them.',
  'admin.changelog.ledger.region': 'Boot ledger',
  'admin.changelog.ledger.blurb':
    'One row per start whose version or configuration differed from the one before it.',
  'admin.changelog.ledger.search': 'Search versions',
  'admin.changelog.ledger.empty': 'No start recorded yet.',
  'admin.changelog.ledger.empty.guidance':
    'Each start that changes the version or the config adds a row here.',
  'admin.changelog.ledger.noMatch': 'No start matches this search.',
  'admin.changelog.current': 'current',
  'admin.changelog.current.heading': 'Configuration as booted',
  'admin.changelog.current.declarations': 'declarations',
  'admin.changelog.toCurrent': 'Read the configuration as booted',
  'admin.changelog.back': 'Back to the changelog',

  // ── One boot (`/changelog/:hash`) ───────────────────────────────────────
  'admin.changelog.one.heading': 'Release',
  'admin.changelog.one.blurb':
    'One recorded start: what it applied to your database, and how its configuration differed from the start before it.',
  'admin.changelog.boot.region': 'Boot record',
  'admin.changelog.boot.heading': 'Boot',
  'admin.changelog.field.version': 'Version',
  'admin.changelog.notVersioned': 'Not versioned',
  'admin.changelog.copyConfigHash': 'Copy config hash',
  'admin.changelog.field.bootedAt': 'Booted',
  'admin.changelog.field.bootedBy': 'Started by',
  'admin.changelog.field.engine': 'Engine',
  'admin.changelog.field.previousEngine': 'Previous engine',
  'admin.changelog.field.config': 'Config',
  'admin.changelog.field.previousConfig': 'Previous config',
  'admin.changelog.diff.heading': 'Configuration diff',
  'admin.changelog.diff.baseline':
    'The first recorded boot has nothing before it to compare against, so it carries no diff.',
  'admin.changelog.diff.pruned':
    'The boot this one followed has been pruned, so there is nothing left to diff against.',
  'admin.changelog.diff.redaction':
    'Both sides of this diff are starts that happened. Credentials were redacted before either was stored. Export it to read the lines.',
  'admin.changelog.ddl.heading': 'Tables changed',
  'admin.changelog.ddl.empty':
    'No table changed: the engine derived nothing to apply from this configuration.',
  'admin.changelog.migrations.heading': 'Engine migrations',
  'admin.changelog.migrations.empty': 'None: the engine did not change.',

  // ── The configuration as booted (`/changelog?view=current`) ─────────────
  'admin.schema.heading': 'Schema',
  'admin.schema.declared.heading': 'Declared configuration',
  'admin.schema.declared.region': 'Declared configuration',
  'admin.schema.declared.empty': 'This config declares nothing yet.',
  'admin.schema.raw.heading': 'Declarations by family',
  'admin.schema.raw.summary': 'Export the configuration to read or share the whole document.',
  'admin.schema.nav.region': 'Configuration',
  'admin.schema.nav.overview': 'Overview',
  'admin.schema.nav.rootKeys': 'Root keys',
  'admin.schema.overview.body':
    'What this server booted with, decoded and redacted. Choose a root key to read one family, or export the whole configuration below.',

  'admin.schema.counts.tables': 'Tables',
  'admin.schema.counts.pages': 'Pages',
  'admin.schema.counts.forms': 'Forms',
  'admin.schema.counts.automations': 'Automations',
  'admin.schema.counts.agents': 'Agents',
  'admin.schema.counts.buckets': 'Buckets',
  'admin.schema.counts.connections': 'Connections',

  // ── LOCKED · audit ──────────────────────────────────────────────────────
  //
  // Three statements about what this software does with the operator's config
  // and their AI's reach. Each is the sentence a reader would cite if they were
  // wrong about it afterwards: what the console does with a running config,
  // what it redacts, and what an AI can touch by default.
  'admin.locked.audit.schema.readOnlyNotice':
    'Edit your app config file and restart to change any of this. The console reads the running configuration; it never writes it.',
  'admin.locked.audit.schema.redactionNotice':
    'The configuration this instance booted from, exactly as it is running. Credentials are redacted before the page is built.',
  'admin.locked.audit.mcp.exposureNotice':
    'Your AI can do only what your account can do: its role decides.',

  // The callout heading above the read-only notice. Not locked on its own — it
  // is a label, and the sentence under it carries the claim.
  'admin.schema.readOnly.heading': 'Configuration lives in code',
} as const
