/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

// The string table of the operator-DATA surfaces.
//
// One catalogue file per area rather than one alphabetised object, for the
// reason `app.ts` gives about the split generally: the console is being
// authored by several hands at once, and two of them appending keys to one
// object is a merge conflict on every commit. `chrome.ts` keeps the shell, the
// breadcrumb vocabulary and the document titles; `console.ts` the overview, the
// account cluster and the auth surfaces; this file the data cluster;
// `developers.ts` the API/MCP/schema trio. `app.ts` merges them into the one
// table the interpreter sees, so a key's HOME is an authoring convenience and
// its ADDRESS is unchanged.
//
// ─── WHAT IS KEYED HERE, AND WHAT DELIBERATELY IS NOT ──────────────────────
//
// `content`-bound strings AND `aria-label`s. The full measured table of which
// slots resolve a `$t:` token lives in `console.ts` and is not repeated here —
// read it before adding a key to a slot it does not list.
//
// The short version, and the two corrections that matter. An early revision of
// this note said a token in `props` never resolves: FALSE for an `aria-label`,
// which lands on the rendered element and does resolve, on a plain element and
// on an island host alike. A later one said a field an island re-reads out of
// the component — a `kpi.label`, a grid column `label`, an `emptyMessage` —
// never resolves: that was true when it was written and is FALSE since
// `resolveComponentTranslationTokens` landed, because it walks the component
// BEFORE island props are built. Both were verified live on 2026-09-18, in
// English and in French.
//
// What still does not resolve is narrow and named: a caption the graph or
// matrix resolver copies into `graphView` / `matrixView`, which is projected
// ahead of that pass and skipped by it. Six of those are literals in
// `organisation.ts`.
//
// The three footprint captions ARE lifted here now, under `admin.locked.audit.`
// The earlier note kept them on the page so the argument stayed beside the page
// making it. That reasoning loses to a stronger one: each says what a published
// number means and who took it, so an operator free to reword them could make
// this instance report a footprint figure that does not mean what it says.
//
// Namespaced `admin.<surface>.<slot>`, like `console.ts`, so an operator's own
// table can never collide with the console's.

export default {
  // ── Organisation (`/organisation`) ──────────────────────────────────────
  //
  // The blurb is the page's `sr-only` orienting sentence, so it names the three
  // checks, the matrix and the map — and not the three lenses the canvas draws
  // that are still absent: it must describe what the page SHOWS, and a
  // screen-reader user told about drawings that are not there has been
  // misdirected by the one sentence written for them. It gained its second
  // clause when the matrix shipped, its third when the map did and its fourth
  // when the lanes did; it takes a fifth the day Reach or Agents land.
  //
  // There is no `.heading` key for any region, and the absence is the point:
  // the tab trigger above each one already says `Findings`, `Matrix` or `Map`,
  // so a heading repeating it was the restated heading [internal ref] §D4 names
  // outright. What survives is `.region` — the fuller phrase that names the
  // landmark for a screen reader (`Structural findings`, `Grant matrix`,
  // `Access map`), which is doing work the one-word trigger cannot.
  //
  // The findings region is still not called the canvas's own `What the map
  // found`. The canvas puts that phrase UNDER the map, as its caption; here the
  // findings are a lens of their own, addressable at `?tab=findings` and
  // readable without opening the map at all. Borrowing the caption would name
  // one lens after another.
  'admin.organisation.heading': 'Access',
  'admin.organisation.blurb':
    'Who can open what in your app, and where it is more open than it should be. Each problem says what to change in your app’s settings file.',
  'admin.organisation.tabs.region': 'Access views',
  'admin.organisation.findings.region': 'Structural findings',
  'admin.organisation.findings.people': 'people',
  'admin.organisation.findings.blurb':
    'Checked again each time you open this page. A problem goes away once the setting that causes it is changed.',
  'admin.organisation.accepted.region': 'Accepted findings',
  'admin.organisation.accepted.badge': 'Accepted',
  'admin.organisation.accepted.decision': 'Decision',
  'admin.organisation.accepted.nothingLeft':
    'Nothing left to review. Accepted findings are listed below.',
  'admin.organisation.matrix.region': 'Grant matrix',
  'admin.organisation.matrix.blurb':
    'Each row is something your app holds; each column is who can reach it, a role or everyone. A cell shows what they can do, and a dash means no access.',
  'admin.organisation.matrix.legend': 'How to read a cell',
  'admin.organisation.matrix.legend.read': 'See',
  'admin.organisation.matrix.legend.create': 'Add',
  'admin.organisation.matrix.legend.update': 'Change',
  'admin.organisation.matrix.legend.delete': 'Delete',
  'admin.organisation.matrix.legend.none': 'No access',
  'admin.organisation.map.region': 'Access map',
  // What the map adds over the matrix, in one sentence, because two lenses over
  // one read have to justify being two.
  //
  // The matrix crosses resources with grant SOURCES: it answers "which role
  // reaches this table". It cannot answer "which PERSON reaches this table",
  // because the people are not on either axis — the membership edge that joins
  // a person to a role is a fact the grid has nowhere to put. The map adds that
  // column and that edge, so it draws the whole chain rather than its last link.
  'admin.organisation.map.blurb':
    'The chain the matrix collapses: the people and agents that act, the roles and teams that authorise them, and Everyone, and the resources they reach — drawn left to right, one line per grant. Selecting anything follows its chain and dims what it does not touch. The table beneath carries the same nodes and the same grants as text.',
  'admin.organisation.processes.region': 'Automation lanes',
  // What Processes adds, and it is not a wider version of the map.
  //
  // The other three lenses are three readings of one access graph, and every
  // one of them is about a PRINCIPAL — who acts, what authorises them, what
  // they reach. This one draws the part of the app where nobody acts at all: an
  // automation fires on its trigger whether or not a person is there. So the
  // blurb names what the lens IS rather than what it adds to the one before it,
  // and it spells out the two weights, because a dashed lane is the one thing
  // on the drawing a reader cannot work out by looking at it.
  'admin.organisation.processes.blurb':
    'What runs with nobody in front of it: each automation as a lane, and the steps it takes along it, in the order it takes them. A dashed lane is paused; a grey one is switched off in the configuration. The table beneath carries the same lanes and the same steps as text.',
  // ── The lens vocabulary: tab strip, drawings, grid ──────────────────────
  //
  // These were LITERALS until 2026-09-18, under a comment asserting that a
  // component's own schema field is not on the `$t:` substitution pass. That
  // premise went stale: `resolveComponentTranslationTokens`
  // (`src/presentation/render/i18n/translation-handler.ts:245`, called from
  // `component-renderer.tsx:367`) walks EVERY schema-level field of a component
  // except `props`, `children`, `content`, `panels`, `responsive`, `i18n`,
  // `graphView` and `matrixView` — each of which another pass owns. So a
  // `matrix` `label`/`emptyMessage`, a `graph` `label`/`emptyMessage`, a
  // `data-table` `columns[].label` / `valueLabels` / `emptyMessage` and a
  // `kpi` `label` all resolve now, and a tab caption resolves through
  // `buildTabsItems` → `localizeChildLabel`.
  //
  // The exception, measured the same day: an axis caption the graph or matrix
  // RESOLVER copies into its `graphView` / `matrixView` is baked in before that
  // pass runs, and those two keys are the ones it skips. Six captions are
  // therefore literals in `organisation.ts` rather than keys here, each with
  // its French in a comment — see the note where the keys would have gone.
  //
  // Panel ids stay DECLARED in `organisation.ts` regardless: a caption's id is
  // derived from the raw token's key when none is written, and `?tab=` is an
  // address that must not move with the active locale.
  'admin.organisation.tabs.matrix': 'Matrix',
  'admin.organisation.findingsFact': 'findings',
  'admin.organisation.tabs.map': 'Map',
  'admin.organisation.tabs.reach': 'Reach',
  'admin.organisation.tabs.processes': 'Processes',

  'admin.organisation.degraded.heading': 'Part of the graph could not be read.',
  'admin.organisation.degraded.body':
    'Findings that depend on the unread source are missing rather than absent, so this list is incomplete. Check the server log for the failure.',

  // The matrix's `cell.flag.label`, the map's three column captions and the two
  // lane captions are keyed here. They were literals until the order was fixed:
  // the drawing was projected into a `graphView` / `matrixView` before the `$t:`
  // pass ran, so a key there shipped verbatim. The component is translated
  // first now. The skip is as wide as it ever was, so a NODE's own label — which
  // came back from the endpoint — is data, not vocabulary, and is not on this
  // list.
  'admin.organisation.matrix.label':
    'Resources by grant source. The table below carries the same grants as text.',
  'admin.organisation.matrix.empty':
    'Nothing to cross. This app declares no resources, or no roles, teams or open grants that could reach them.',
  'admin.organisation.matrix.flag': 'Open to everyone',
  // The Map and Processes mark: a node a structural finding names.
  'admin.organisation.graph.flag': 'Named by a finding',

  'admin.organisation.map.label':
    'Who reaches what, and through which grant. The table below carries the same nodes and grants as text.',
  'admin.organisation.map.empty':
    'Nothing to map. This app declares no principals, no grant sources, or no resources they could reach.',
  'admin.organisation.map.column.principals': 'Principals',
  'admin.organisation.map.column.grantSources': 'Grant sources',
  'admin.organisation.map.column.resources': 'Resources',

  'admin.organisation.processes.label':
    'Each automation as a lane, with the steps it runs along it. The table below carries the same lanes and steps as text.',
  'admin.organisation.processes.empty':
    'Nothing runs on its own. This app declares no automations.',
  'admin.organisation.processes.lane': 'Automation',
  'admin.organisation.processes.stations': 'Steps, in order',

  'admin.organisation.reach.region': 'Access graph as text',
  'admin.organisation.reach.blurb':
    'Every relationship, one per row: the same facts as the matrix and the map, as text you can sort and copy. Sort by Route to see what is open to everyone.',
  'admin.organisation.reach.things': 'Items on the map',
  'admin.organisation.reach.relationships': 'Relationships',
  'admin.organisation.reach.from': 'Source',
  'admin.organisation.reach.kind': 'Relationship',
  'admin.organisation.reach.to': 'Target',
  'admin.organisation.reach.ops': 'Permits',
  'admin.organisation.reach.route': 'Route',
  'admin.organisation.reach.openRung': 'Everyone',
  'admin.organisation.reach.kind.member': 'stands in',
  'admin.organisation.reach.kind.grant': 'is granted',
  'admin.organisation.reach.kind.trigger': 'may trigger',
  'admin.organisation.reach.kind.escalation': 'escalates to',
  'admin.organisation.reach.kind.step': 'then',
  'admin.organisation.reach.empty':
    'No relationships. Nothing in this app grants anything to anybody.',

  // What each person and agent can reach — the four per-principal figures the graph read
  // publishes on every `person` and `agent` node.
  //
  // The four terms are ALSO explained in the panel's own `<dl>`, which stays
  // LITERAL — and the reason is not the one an earlier draft of this comment
  // gave. It said a `description-list` item is off the `$t:` pass; MEASURED, it
  // is not: a token in `items[].term` resolves server-side, and zero raw `$t:`
  // survive in the response. What it does NOT emit is the `data-translations`
  // twin the language switch repaints from, so a key there renders the English
  // value and stays English after the switch — today.
  //
  // It is left literal to match the legend shipped beside it on the same page,
  // not because a key is impossible. Keying both is a one-line follow-up for
  // whoever closes the French pass, and it is the right move the day the mount
  // resolves the console's locale server-side (`fr.ts` names that seam).
  'admin.organisation.reach.position.heading': 'What each person and agent can reach',
  'admin.organisation.reach.position.holds': 'Roles and teams',
  'admin.organisation.reach.position.reaches': 'Can reach',
  'admin.organisation.reach.position.writes': 'Can change',
  'admin.organisation.reach.position.duplicateRoutes': 'Reached twice or more',

  // Exceptions — the narrowings beneath the Matrix grid. `scope` is the AXIS a
  // narrowing applies to, which is why its two values read as the nouns
  // `Columns` and `Rows` rather than as the wire's `field` / `row`: a reader
  // meets this in a table cell, not in a schema.
  'admin.organisation.exceptions.heading': 'Where a cell is not the whole truth',
  'admin.organisation.exceptions.resource': 'Resource',
  'admin.organisation.exceptions.scope': 'Scope',
  'admin.organisation.exceptions.scope.field': 'Columns',
  'admin.organisation.exceptions.scope.row': 'Rows',
  'admin.organisation.exceptions.op': 'Operation',
  'admin.organisation.exceptions.field': 'Field',
  'admin.organisation.exceptions.rung': 'Granted to',
  'admin.organisation.exceptions.rung.everyone': 'Everyone',
  'admin.organisation.exceptions.rung.anySession': 'Anyone signed in',
  'admin.organisation.exceptions.rung.roles': 'Named roles',
  'admin.organisation.exceptions.detail': 'Detail',
  'admin.organisation.exceptions.empty': 'No narrowings declared.',

  // ── Templates (`/templates`, `/templates/:path*`) ───────────────────────
  'admin.templates.heading': 'Templates',
  'admin.templates.blurb':
    'The documents and emails your automations fill in. Open one to see it filled with its sample data. A template changes in the config, never here.',
  'admin.templates.list.region': 'Template assets',
  'admin.templates.row.readBy': 'Read by',
  'admin.templates.kind.html': 'HTML',
  'admin.templates.kind.svg': 'SVG',
  'admin.templates.kind.partial': 'Partial',
  'admin.templates.kind.text': 'Text',
  'admin.templates.kind.docx': 'Word',
  'admin.templates.kind.xlsx': 'Excel',
  'admin.templates.kind.pptx': 'PowerPoint',
  'admin.templates.row.sample': 'Sample data',
  'admin.templates.row.noSample': 'No sample data',
  'admin.templates.empty.title': 'No templates',
  'admin.templates.empty.body':
    'This app ships no template. A template is an HTML, SVG, text, Word, Excel or PowerPoint file an automation fills with data — an invoice, a sheet of labels, a reminder email.',
  'admin.templates.empty.hint':
    'Declare one under assets in the config, with sampleData to preview it here.',
  'admin.templates.preview.blurb': 'rendered with its sample data, the way an automation sends it.',
  'admin.templates.preview.document':
    'Filled with its sample data, as an automation renders it. Scripts and remote images do not load here.',
  'admin.templates.preview.email':
    'Shown as email/send delivers it: style rules inlined, the style block removed.',
  'admin.templates.noSample.title': 'No sample data',
  'admin.templates.noSample.body':
    'This template declares no sampleData, so its fields render empty. Add sampleData to this asset in the config to preview it filled.',
  'admin.templates.file.title': 'This template renders to a file',
  'admin.templates.file.body':
    'Word, Excel and PowerPoint templates produce a file, so there is nothing to show in the browser. To render it with its sample data, run this in the project folder:',

  // ── Footprint (`/analytics?tab=footprint`) ────────────────────────────────────────────

  // ── Records (`/records`, `/records/:table`) ───────────────────────────────
  'admin.tables.heading': 'Records',
  'admin.tables.blurb': 'Choose a table to find, sort and filter its records, then open one.',
  'admin.tables.blurbTable': 'Find a record, then open it.',
  'admin.records.backTo': 'Back to',
  'admin.records.pageBlurb': 'Everything this record holds that you may read.',
  'admin.records.openInSheet': 'Open in the sheet',
  'admin.records.keptByLaw': 'Read only. Kept because the law asks for it.',
  'admin.records.readOnly': 'Read only. Its people change it in the app.',
  'admin.tables.toolbar': 'Record controls',
  'admin.tables.search': 'Find a record',
  'admin.tables.export': 'Download a copy',
  'admin.tables.import': 'Import a file',

  // ── Files (`/files`, `/files/system`, `/files/:bucket`) ────────────
  //
  // TWO blurbs, for the reason Conversations has two: the built-in bucket is a
  // different thing from a declared one, and route order picks the sentence —
  // see `pages/data/buckets.ts`.
  'admin.buckets.heading': 'Files',
  'admin.buckets.blurb':
    'Browse the files stored in your buckets. Choose a bucket to open its browser — search, sort, filter by type, then download a file.',
  'admin.buckets.blurbBucket': 'The files stored in this bucket.',
  'admin.buckets.blurbSystem':
    'Files Sovrium keeps for your app: record attachments, exports and generated documents.',

  // ── Conversations (`/conversations`, `/conversations/:agent`) ─────────────────────────
  //
  // TWO blurbs, because the built-in System Agent is a different thing from a
  // declared one and the sentence that orients an operator has to say so. Which
  // one a page uses is decided by route order, not by a condition — see
  // `pages/data/agents.ts`.
  'admin.agents.heading': 'Conversations',
  'admin.agents.blurb':
    'Every conversation people had with this agent. Open one to read the full thread.',
  'admin.agents.blurbSystem':
    'Sovrium’s own assistant for this app: it reads your config and records to answer questions about them, and never changes them.',
  // The Person facet above the viewer: the caption IS the control's accessible
  // name, and the empty choice is the unfiltered list.
  'admin.conversations.person': 'Person',
  'admin.conversations.everyone': 'Everyone',
  'admin.conversations.period': 'Period',
  'admin.conversations.allTime': 'All time',
  'admin.conversations.last7': 'Last 7 days',
  'admin.conversations.last30': 'Last 30 days',
  'admin.conversations.last90': 'Last 90 days',
  'admin.conversations.search': 'Search…',
  'admin.conversations.searchLabel': 'Search conversations',
  'admin.conversations.toolbar': 'Conversation controls',
  'admin.agents.viewer': 'Agent conversations',
  'admin.agents.header.conversations': 'conversations',
  'admin.agents.header.model': 'Model',
  'admin.agents.header.tools': 'Tools',

  // ── Submissions (`/submissions`, `/submissions/:form`) ──────────────────────────────
  'admin.forms.heading': 'Submissions',
  'admin.forms.blurb':
    'Review the submissions you have received, form by form. Choose a form to browse its inbox, open a submission, or export everything to CSV.',
  'admin.forms.blurbForm': 'What people sent through this form. Open a submission to read it.',

  // ── Connections (`/connections`) ────────────────────────────────────────
  'admin.connections.heading': 'Connections',
  'admin.connections.blurb':
    'Inspect your app’s connections to external services and the state of their tokens: active, expiring soon, expired, or needing a reconnection. Connections are declared in config — here you observe their real state.',
  'admin.connections.status.active': 'Active',
  'admin.connections.status.expiringSoon': 'Expiring soon',
  'admin.connections.status.expired': 'Expired',
  // A token with no refresh token that lapses within 7 days, or has lapsed.
  'admin.connections.status.reconnectNeeded': 'Reconnect needed',
  'admin.connections.status.notConnected': 'Not connected',
  'admin.connections.status.notConfigured': 'Not configured',
  'admin.connections.col.connection': 'Connection',
  'admin.connections.col.type': 'Type',
  'admin.connections.col.status': 'Status',
  'admin.connections.col.tokens': 'Tokens',
  'admin.connections.col.expiration': 'Expiration',
  'admin.connections.col.created': 'Created',
  'admin.connections.col.usedBy': 'Used by',
  'admin.connections.col.lastUsed': 'Last used',
  'admin.connections.col.lastError': 'Last error',
  'admin.connections.col.actions': 'Actions',
  'admin.connections.type.apiKey': 'API key',
  'admin.connections.tokens.none': 'No tokens',
  'admin.connections.tokens.one': '1 user',
  'admin.connections.tokens.two': '2 users',
  'admin.connections.action.connect': 'Connect',
  'admin.connections.action.reconnect': 'Reconnect',
  'admin.connections.action.disconnect': 'Disconnect',
  'admin.connections.action.disconnectConfirm': 'Disconnect this account?',
  'admin.connections.action.disconnectMessage':
    'Its tokens are revoked now. Automations that use it fail until someone connects again.',
  'admin.connections.search': 'Search connections',
  'admin.connections.noMatch': 'No connection matches “{query}”',
  'admin.connections.empty': 'No connections',
  'admin.users.heading': 'Users',
  'admin.users.blurb':
    'Everyone who can sign in to your app. Open a person to see what they can do.',
  'admin.users.tabs.region': 'Users sub-views',
  'admin.users.account.heading': 'Account',
  'admin.users.account.blurb':
    'One account: its role, groups and status, the writes an administrator may make on it, and what it can read.',
  'admin.users.account.facts.region': 'Account details',
  'admin.users.account.actions.region': 'Account actions',
  'admin.users.col.lastActive': 'Last active',
  'admin.users.filter.role': 'Filter by role',
  'admin.users.filter.allRoles': 'All roles',
  // Who can open this console, rather than every role: the roles behind each
  // answer are named on the line under the filter.
  'admin.users.filter.access': 'Filter by console access',
  'admin.users.filter.access.everyone': 'Everyone',
  'admin.users.filter.access.yes': 'Can open the console',
  'admin.users.filter.access.no': 'Cannot open the console',
  'admin.users.filter.status': 'Filter by status',
  'admin.users.filter.allStatuses': 'All statuses',
  'admin.users.account.created': 'Created',
  'admin.users.account.lastSignIn': 'Last sign-in',
  'admin.users.account.sessions': 'Active sessions',
  'admin.users.account.twoFactor': 'Two-factor',
  'admin.users.account.signInMethods': 'Sign-in methods',
  'admin.users.account.danger.region': 'End sessions, ban or delete',
  'admin.users.account.danger.heading': 'End sessions, ban or delete',
  'admin.users.account.danger.end': 'Signs them out on every device. They can sign in again.',
  'admin.users.account.danger.ban':
    'Signs them out and stops them signing in until you lift the ban.',
  'admin.users.account.danger.delete':
    'Deletes the account at once, with its files and the records it created. This can’t be undone.',
  'admin.users.account.danger.body':
    'Banning signs this person out and stops them signing in until you lift it. Deleting removes the account and cannot be undone.',
  'admin.users.account.danger.self':
    'This is your account. To ban or delete it, ask another admin.',
  'admin.users.account.danger.self.chrome': 'This is your account.',
  'admin.users.account.danger.self.guidance':
    'To ban or delete it, ask another admin. To sign out, use the account menu.',
  'admin.users.account.roles.region': 'Assignable roles',
  'admin.users.account.roles.heading': 'Assignable roles',
  'admin.users.account.roles.source': 'from your config file',
  // Access — the scope-table grants this account holds, read-only, beside the
  // way to Access › Reach, where every path to a table is drawn.
  'admin.users.account.access.region': 'Access',
  'admin.users.account.access.heading': 'Access',
  'admin.users.account.access.body':
    'What this person can read and write, with the grant behind each line. Grants change through the API, the seed or automations, never here.',
  'admin.users.account.access.grid': 'Grants',
  'admin.users.account.access.reach': 'Access › Reach',

  // ── Invitations (`/users?tab=invitations`) ──────────────────────────────────

  // ── Analytics (`/analytics`) ────────────────────────────────────────────────
  //
  // TWO blurbs, because the lede describes what the page SHOWS and has to track
  // whether it can show anything. Promising the trend and the top pages
  // directly above an "Analytics is not enabled" panel reads as a broken page
  // rather than an unconfigured one. Which one renders is decided by the host
  // app's declaration, not by a condition — see `pages/data/pages.ts`.
  'admin.pages.heading': 'Analytics',
  'admin.pages.blurb':
    'Measure your pages’ audience over the last 30 days: views, visitors, and sessions, the trend over time, the most-viewed pages, where the traffic came from, what it browsed with, and the raw event log.',
  'admin.pages.blurbDisabled':
    'Measure your pages’ audience: views, visitors, sessions and their sources.',
  'admin.pages.off.title': 'Analytics is off for this app.',
  // Split around the key, which the page draws as code between the two halves.
  'admin.pages.off.guidance.before': 'Add',
  'admin.pages.off.guidance.after':
    'to your config file, then restart the app. Page views count from then on.',
  'admin.pages.tabs.region': 'Analytics sub-views',

  // ── Runs (`/runs`) ─────────────────────────────────────
  //
  // The blurb says what the list is and the one thing to do with it, in words
  // someone who never read the config understands. Where a disabled automation
  // is turned back on is said on that automation's row, where it applies.
  'admin.automations.heading': 'Runs',
  'admin.automations.blurb':
    'Every run of your automations, newest first, and the automations themselves. Open a run to see what it did.',
  'admin.automations.tabs.region': 'Runs sub-views',
  'admin.automations.metrics.region': 'Run metrics',
  'admin.automations.tabs.history': 'History',
  'admin.automations.tabs.automations': 'Automations',
  'admin.automations.metrics.automations': 'Automations',
  'admin.automations.metrics.runs24h': 'Runs (24h)',
  'admin.automations.metrics.failures24h': 'Failures (24h)',
  'admin.automations.metrics.showFailed': 'Show failed only',
  'admin.automations.metrics.successRate': 'Success rate',
  // Both confirm gates on this surface (Pause, Retry) spell their cancel label
  // out: the gate's own default is French, whatever the console's language.
  'admin.automations.cancel': 'Cancel',

  // ── Links (`/links`, `/links/:slug`) ──────────────────────────────
  //
  // The DEEP-DIVE's heading and blurb are deliberately absent from this table.
  // Both carry `$record.*` references resolved from the page-level `{ system }`
  // binding, and a key whose value is a template belongs beside the binding that
  // fills it rather than in a catalogue that reads as a list of finished
  // sentences.
  'admin.links.heading': 'Links',
  'admin.links.blurb':
    'Read how your short links are performing, and open the one you need to change. The figures come from the same click store the Analytics surface reads; the catalog below lists every link this instance serves, whether it was declared in config or minted here.',
  // ── Region names (accessible landmarks) ─────────────────────────────────
  //
  // An `aria-label` on a `section` is the name a screen-reader user hears when
  // they list the page's regions, so it is the sighted heading's equivalent and
  // is keyed beside it. Where a region already carries a visible heading, both
  // point at the SAME key: two spellings of one landmark is a defect a sighted
  // reviewer cannot see.
  'admin.agents.region': 'Conversations',
  'admin.agents.loading': 'Loading conversations…',
  'admin.automations.region': 'Automations',
  'admin.buckets.browser.region': 'File browser',
  'admin.buckets.layout': 'Layout',
  'admin.buckets.layout.list': 'List',
  'admin.buckets.layout.grid': 'Grid',
  'admin.buckets.upload.failed': 'Couldn’t upload {file}.',
  // The three rules keys keep a space at each end: they sit between other
  // elements of one line, and the spaces are what separate the words for a
  // screen reader (the line's flex gap is not text).
  'admin.buckets.public': 'Public',
  'admin.connections.region': 'Connections',
  'admin.forms.metrics.region': 'Form metrics',
  'admin.forms.submissions.region': 'Submissions',
  'admin.users.metrics.region': 'User metrics',
  'admin.users.region': 'Users',
  'admin.invitations.form.region': 'Invite a teammate',
  'admin.invitations.form.blurb': 'They get an email with a link to join.',
  'admin.invitations.sent': 'Invitation sent to $response.user.email',
  'admin.invitations.pending.region': 'Pending invitations',

  // ── Empty states: the three different problems ──────────────────────────
  //
  // BRAND §7: a console showing nothing must say WHICH nothing. "This app
  // declares none" is a configuration fact and reads differently from "nothing
  // matched" — the second is a search result, the first is an instruction. Each
  // whole-page empty state is therefore a triple: what it is, why it is empty,
  // and the one next action ([internal ref] D4 keeps the next-action sentence).
  'admin.tables.empty.heading': 'No tables',
  'admin.tables.empty.body':
    'This app declares no tables yet. Add one in your app config to start capturing records.',
  'admin.tables.empty.hint': 'Add a table first — records follow.',
  'admin.forms.empty.heading': 'No forms',
  'admin.forms.empty.body':
    'This app declares no forms yet. Add one in your app config to start receiving submissions.',
  'admin.forms.empty.hint': 'No forms yet — the inbox follows.',
  'admin.automations.empty.heading': 'No automations',
  'admin.automations.empty.body':
    'This app declares no automations yet. Add one in your app config to see its runs appear here.',
  'admin.automations.empty.hint': 'No automations yet — so nothing to run.',

  // ── Runs · catalog (`/runs?tab=automations`) ──────────────
  'admin.automations.catalog.col.automation': 'Automation',
  'admin.automations.catalog.col.trigger': 'Triggers',
  'admin.automations.catalog.col.state': 'State',
  'admin.automations.catalog.col.paused': 'Paused',
  'admin.automations.catalog.col.setup': 'Setup',
  'admin.automations.catalog.col.placeholders': 'Left to set up',
  'admin.automations.catalog.needsSetup.1': 'Needs setup · 1',
  'admin.automations.catalog.needsSetup.2': 'Needs setup · 2',
  'admin.automations.catalog.needsSetup.3': 'Needs setup · 3',
  'admin.automations.catalog.needsSetup.4': 'Needs setup · 4',
  'admin.automations.catalog.needsSetup.5': 'Needs setup · 5',
  'admin.automations.catalog.needsSetup.6': 'Needs setup · 6',
  'admin.automations.catalog.needsSetup.7': 'Needs setup · 7',
  'admin.automations.catalog.needsSetup.8': 'Needs setup · 8',
  'admin.automations.catalog.needsSetup.9': 'Needs setup · 9',
  'admin.automations.catalog.needsSetup.10': 'Needs setup · 10',
  'admin.automations.catalog.needsSetup.11': 'Needs setup · 11',
  'admin.automations.catalog.needsSetup.12': 'Needs setup · 12',
  'admin.automations.catalog.needsSetup.13': 'Needs setup · 13',
  'admin.automations.catalog.needsSetup.14': 'Needs setup · 14',
  'admin.automations.catalog.needsSetup.15': 'Needs setup · 15',
  'admin.automations.catalog.needsSetup.16': 'Needs setup · 16',
  'admin.automations.catalog.needsSetup.17': 'Needs setup · 17',
  'admin.automations.catalog.needsSetup.18': 'Needs setup · 18',
  'admin.automations.catalog.needsSetup.19': 'Needs setup · 19',
  'admin.automations.catalog.needsSetup.20': 'Needs setup · 20',
  'admin.automations.catalog.state.active': 'Active',
  'admin.automations.catalog.state.paused': 'Paused',
  'admin.automations.catalog.state.disabled': 'Disabled in config',
  'admin.automations.catalog.action.pause': 'Pause',
  'admin.automations.catalog.action.resume': 'Resume',
  // The second sentence is a verified claim: every gate is read at dispatch,
  // nothing re-checks inside the run loop, so a run in flight finishes.
  'admin.automations.catalog.pause.title': 'Pause this automation?',
  'admin.automations.catalog.pause.message':
    'New runs stop until you resume. A run already in progress is not cancelled.',
  // `$record.name` is filled from the row pressed: on a catalogue of many, the
  // toast says WHICH automation, rather than leaving the operator to guess.
  'admin.automations.catalog.pause.toast': '$record.name paused',
  'admin.automations.catalog.pause.failed': 'Couldn’t pause $record.name.',
  'admin.automations.catalog.pause.retry': 'Retry',
  'admin.automations.catalog.resume.toast': 'Automation resumed',
  'admin.automations.catalog.empty': 'No automations',

  // ── Runs · run history (`/runs`) ──────────────────────────
  'admin.automations.runs.heading': 'Run history',
  'admin.automations.runs.filter.allAutomations': 'All automations',
  'admin.automations.runs.filter.automation': 'Filter by automation',
  'admin.automations.runs.filter.trigger': 'Filter by trigger',
  'admin.automations.runs.filter.allTriggers': 'All triggers',
  'admin.automations.runs.filter.allStatuses': 'All statuses',
  'admin.automations.runs.filter.status': 'Filter by status',
  'admin.automations.runs.filter.period': 'Filter by period',
  'admin.automations.runs.filter.anyTime': 'Any time',
  'admin.automations.runs.filter.showRoutine': 'Show routine runs',
  // The operator's words for the engine's three terminal statuses — the status
  // filter's options AND the grid's status cells, so both read one vocabulary.
  'admin.automations.runs.status.success': 'Success',
  'admin.automations.runs.status.failed': 'Failed',
  'admin.automations.runs.status.partial': 'Partial',
  'admin.automations.runs.status.waitingApproval': 'Waiting for approval',
  'admin.automations.runs.status.waitingDelay': 'Waiting to resume',
  'admin.automations.runs.status.rejected': 'Rejected',
  'admin.automations.runs.status.cancelled': 'Cancelled',
  'admin.automations.runs.status.retriesExhausted': 'Retries exhausted',
  'admin.automations.runs.status.timedOut': 'Timed out',
  'admin.automations.runs.status.queued': 'Queued',
  'admin.automations.runs.status.running': 'Running',
  'admin.automations.runs.status.skipped': 'Skipped',
  // A step a filter stopped, read on the run page (the run itself reads skipped).
  'admin.automations.runs.step.filtered': 'Filtered out',
  // A step the run is parked inside until its wait ends.
  'admin.automations.runs.step.waiting': 'Waiting',
  'admin.automations.runs.col.automation': 'Automation',
  'admin.automations.runs.filter.submission': 'Started by submission',
  'admin.automations.runs.col.trigger': 'Trigger',
  'admin.automations.runs.col.status': 'Status',
  'admin.automations.runs.col.started': 'Started',
  'admin.automations.runs.col.duration': 'Duration',
  'admin.automations.runs.col.stepCount': 'Steps',
  'admin.automations.runs.col.record': 'Record',
  'admin.automations.runs.col.attempt': 'Attempt',
  'admin.automations.runs.col.error': 'Error',
  'admin.automations.runs.action.record': 'Open record',
  'admin.automations.runs.action.view': 'View run',
  'admin.automations.runs.search': 'Find a run',
  'admin.automations.runs.emptyGuide':
    'A run appears here each time one of your automations starts.',
  'admin.automations.runs.empty': 'No runs',
  'admin.automations.runs.noMatch': 'No run matches “{query}”',

  // ── Runs · one run (`/runs/:id`) ──────────────────
  // The one thing a run page cannot answer with a control: configuration is
  // code-only, so the page names the address instead of offering an
  // edit affordance it would have to refuse.
  'admin.automations.runs.detail.configuredInCode':
    'Configured in code, not here. Edit the app config and restart to change it.',
  'admin.automations.runs.detail.blurb':
    'One run: what it was given, and what each step did and logged.',
  // Shown in place of a step's log when the step wrote no line.
  'admin.automations.runs.detail.noLogs': 'This step logged nothing.',
  'admin.automations.runs.detail.field.automation': 'Automation',
  'admin.automations.runs.detail.field.status': 'Status',
  'admin.automations.runs.detail.field.trigger': 'Trigger',
  'admin.automations.runs.detail.field.started': 'Started',
  'admin.automations.runs.detail.field.finished': 'Finished',
  'admin.automations.runs.detail.field.duration': 'Duration',
  'admin.automations.runs.detail.field.attempt': 'Attempt',
  'admin.automations.runs.detail.facts.title': 'Run',
  'admin.automations.runs.detail.facts.description':
    'What started it, how it ended, and how long it took.',
  'admin.automations.runs.detail.failure': 'Failure',
  'admin.automations.runs.detail.failure.next': 'Fix the cause, then retry this run.',
  'admin.automations.runs.detail.failure.connections': 'Open connections',
  'admin.automations.runs.detail.failure.env': 'Open environment',
  'admin.automations.runs.detail.defect.title': 'Sovrium stopped this run with an internal error',
  'admin.automations.runs.detail.defect.description':
    'This is a fault in Sovrium, not in your app config. Retrying may fail the same way.',
  'admin.automations.runs.detail.status.defect': 'Failed · internal error',
  'admin.automations.runs.detail.failure.stepTitle': 'This run failed on one of its steps',
  'admin.automations.runs.detail.failure.stepTitleNamed':
    'Step $record.failedStep.number failed · $record.failedStep.label',
  'admin.automations.runs.detail.otherRuns': 'Other runs of',
  'admin.automations.runs.detail.dataInOut': 'Data in and out',
  'admin.automations.runs.detail.showTrigger': 'Show trigger data',
  'admin.automations.runs.detail.definedAs': 'Defined in your app config as',
  'admin.automations.runs.detail.changeThere': '. Change it there, then restart the app.',
  'admin.automations.runs.detail.log': 'Log',
  'admin.automations.runs.detail.dataIn': 'Data in',
  'admin.automations.runs.detail.dataOut': 'Data out',
  'admin.automations.runs.detail.steps': 'Steps',
  'admin.automations.runs.detail.stepsNone': 'This run stopped before its first step finished.',
  // The run page reads top to bottom: what started it, what each step did, how
  // it ended.
  'admin.automations.runs.detail.trigger': 'Trigger',
  'admin.automations.runs.detail.trigger.description':
    'What started this run, exactly as the first step received it.',
  'admin.automations.runs.detail.triggerData': 'Trigger data',
  'admin.automations.runs.detail.outcome': 'Outcome',
  // In place of a step's empty output box. Its error, when it failed, is above.
  'admin.automations.runs.detail.noOutput': 'This step returned nothing.',
  'admin.automations.runs.detail.back': 'Back to runs',
  // Retry starts a NEW run and leaves this one as it was — the message says so.
  'admin.automations.runs.detail.retry': 'Retry',
  'admin.automations.runs.detail.retry.title': 'Confirm retry',
  'admin.automations.runs.detail.retry.message':
    'The automation runs again as a new run. This run is kept as it is.',
  'admin.automations.runs.detail.retry.toast': 'Retry started',
  'admin.automations.runs.detail.retry.error': 'The run was not retried.',

  // ── Submissions · one form (`/submissions/:form`) ─────────────────────────────
  'admin.forms.openForm': 'Open form',
  'admin.forms.tabs.region': 'Submissions sub-views',
  'admin.forms.trend.region': 'Submissions over time',
  // The value line shared by every gap card. Deliberately not "0" and not
  // "unavailable": nothing failed, the figure is simply not instrumented.
  'admin.forms.dropOff.heading': 'Drop-off per step',
  'admin.forms.dropOff.singlePage': 'Not applicable: single-page form',
  'admin.forms.reveal': 'Reveal answers',
  'admin.forms.answers': 'Answers',
  'admin.forms.submitter': 'Submitter',
  'admin.forms.anonymous': 'Anonymous',
  'admin.forms.runs': 'Runs it started',
  'admin.forms.openRecord': 'Open the record',
  'admin.forms.seeRuns': 'See its runs',
  'admin.forms.status.received': 'Received',
  'admin.forms.status.processing': 'In progress',
  'admin.forms.status.processed': 'Processed',
  'admin.forms.status.failed': 'Failed',
  'admin.forms.status.spam': 'Spam',
  'admin.forms.export.region': 'Download a copy',
  'admin.forms.scope': 'The 25 newest answers. Search looks through all of them.',

  // ── Analytics (`/analytics`) ────────────────────────────────────────────────
  'admin.pages.metrics.region': 'Audience metrics',
  'admin.pages.trend.region': 'Audience trend',
  'admin.pages.top.region': 'Most-viewed pages',
  'admin.pages.acquisition.heading': 'Acquisition',
  'admin.pages.referrers.region': 'Top referrers',
  'admin.pages.campaigns.region': 'Campaigns',
  'admin.pages.technology.heading': 'Technology',
  'admin.pages.devices.region': 'Device types',
  'admin.pages.browsers.region': 'Browsers',
  'admin.pages.os.region': 'Operating systems',
  'admin.pages.events.heading': 'Event log',

  // ── Links (`/links`, `/links/:slug`) ────────────────────────────────────
  //
  // The period chips are keyed even though two of the three are near-identical
  // across languages: a French console writes "7 j", not "7d", and leaving the
  // odd one out literal would hide that from whoever translates the pair.
  'admin.links.period.region': 'Period',
  'admin.links.period.24h': '24h',
  'admin.links.period.7d': '7d',
  'admin.links.period.30d': '30d',
  'admin.links.metrics.region': 'Link metrics',
  'admin.links.trend.region': 'Link click trend',
  'admin.links.catalog.region': 'Link catalog',
  'admin.links.unavailable.region': 'Link metrics unavailable',
  'admin.links.unavailable.heading': 'Click metrics are not available',
  'admin.links.unavailable.body':
    'Link clicks are recorded through the built-in analytics engine. Enable analytics in your app config to measure them — the catalog below works either way.',
  'admin.links.definition.heading': 'Definition',
  'admin.links.definition.region': 'Link definition',
  'admin.links.qr.region': 'QR code',
  'admin.links.qr.download': 'Download SVG',
  'admin.links.audience.heading': 'Audience',
  'admin.links.referrers.region': 'Referrers',
  'admin.links.devices.region': 'Devices',
  'admin.links.campaigns.region': 'Campaigns',
  'admin.links.clickLog.heading': 'Click log',
  'admin.links.clickLog.region': 'Click log',
  'admin.links.clickLog.notListed':
    "Individual clicks aren't listed under this app's analytics settings. Clicks and Scans above give the totals, rounded to the tens. To list each click, set analytics.profile to full in your app config.",
  'admin.links.definition.full': 'Full definition',
  'admin.links.create.region': 'New link',
  'admin.links.create.heading': 'New link',
  'admin.links.create.body':
    'A slug and where it points. A title, campaign parameters and an expiry are set on the link’s own page once it exists.',
  'admin.links.manage.region': 'Manage this link',
  'admin.links.manage.heading': 'Manage',
  'admin.links.manage.repoint': 'Re-point this link',
  'admin.links.manage.config.heading': 'Declared in configuration',
  'admin.links.manage.config.body':
    'This link is declared in your config file. Change it there and restart the app; the console never changes your config.',

  // ── Footprint (`/analytics?tab=footprint`) ────────────────────────────────────────────
  'admin.footprint.measured.heading': 'Measured',
  'admin.footprint.intro': 'Resources this instance used to serve pages.',
  'admin.footprint.storage.heading': 'Storage',
  'admin.footprint.storage.region': 'Storage consumers',
  'admin.footprint.configuration.heading': 'Configuration',
  'admin.footprint.levers.region': 'Eco levers',
  'admin.footprint.rgesn.blurb':
    'Ecoconception is a design practice, not runtime state, so it is not scored here. How the engine measures against the French référentiel is published once, for every install:',
  'admin.footprint.rgesn.link': 'How Sovrium measures up against RGESN 2024',

  // ── LOCKED · audit ──────────────────────────────────────────────────────
  //
  // Each of the three says what a published number MEANS and which instrument
  // took it. An operator free to reword them could make this instance report a
  // footprint figure that does not mean what it says — which is the same class
  // of harm as a softened erasure notice, arriving through a different door.
  'admin.locked.audit.footprint.measuredProvenance':
    'Measured by this process since it started; the counters reset when it restarts. Grades read each response’s Content-Length via the X-Eco-Index header — not a Lighthouse or EcoIndex.fr score, which inspect the rendered page. Grades are recorded only while ECO_INDEX_HEADER is on. The hit rate counts only renders the cache was offered: signed-in and dynamic requests bypass it, so an instance without anonymous traffic shows — rather than a rate.',
  'admin.locked.audit.footprint.storageProvenance':
    'The three largest consumers, measured on request. Each row names the instrument behind its number, because a size with no stated origin cannot be told apart from one nobody took. A dash (—) in place of a size means the probe was unavailable — a zero means the resource was measured and is empty.',
  'admin.locked.audit.footprint.configurationProvenance':
    'Read from the environment on every request, so a change takes effect on the next refresh. Configuration is declared, not measured: it describes how this instance is set up, not what it emitted.',

  // ── Connections: renewal and refused row actions ─────────────────────────
  'admin.connections.col.renewal': 'Renewal',
  'admin.connections.renewal.automatic': 'Renews automatically',
  'admin.connections.renewal.manual': 'Reconnect to renew',
  'admin.connections.action.authorizeFailed': 'Could not start the connection: $response.message',
  'admin.connections.action.disconnectFailed': 'Could not disconnect: $response.message',
} as const
