# Developer User Stories

> User stories for developers building applications with Sovrium.

## Persona

**Role**: Developer
**Description**: Technical builders who create, configure, and deploy Sovrium applications
**Goals**:

- Build data-driven applications without complex backend development
- Configure authentication, data models, and permissions declaratively
- Deploy applications with minimal operational overhead

## Feature Areas

One folder per area, in alphabetical order. Count the story files of one with
`grep -rlE '^## US-' docs/user-stories/as-developer/<folder> | wc -l`.

| Area                                                | Description                                                                                                    |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| [**Accessibility**](./accessibility/)               | RGAA criteria and the automated WCAG 2.1 AA sweep of every engine-rendered page                                |
| [**Account**](./account/)                           | Account lifecycle: avatar, data export, deletion, GDPR erasure                                                 |
| [**AI**](./ai/)                                     | AI provider config, eco routing, speech-to-text, chat, agents, RAG, memory, MCP                                |
| [**Analytics**](./analytics/)                       | The unified analytics event model, its reader filter, event inspection                                         |
| [**API**](./api/)                                   | Health check endpoint, OpenAPI documentation, error response contract                                          |
| [**App Schema**](./app-schema/)                     | Application metadata, JSON Schema generation, unknown-property refusal                                         |
| [**Assets**](./assets/)                             | Private template, font and image files shipped with the config, never served                                   |
| [**Authentication**](./authentication/)             | Sign-up, sign-in, 2FA, SSO, passkeys, SCIM, sessions, registration control, post-login landing                 |
| [**Automations**](./automations/)                   | Workflow definitions, triggers, actions, connections, operational pause, loop safety                           |
| [**Buckets**](./buckets/)                           | Named file storage containers, signed URLs, image transforms                                                   |
| [**CLI**](./cli/)                                   | Every `sovrium` command: start, build, validate, schema, seed, init, import, library, templates                |
| [**Design**](./design/)                             | The `design` key: component classes and parts, colour ramps, numeric scales, density                           |
| [**Design System**](./design-system/)               | Component types and field types on shadcn/ui's anatomy, foundations, ARIA and pixel baselines                  |
| [**Forms**](./forms/)                               | Top-level forms: fields, logic, multi-step, file uploads, storage, the submission ledger                       |
| [**Infrastructure**](./infrastructure/)             | Default database, email transports, render cache, observability, timezone, packaging tier                      |
| [**Internationalization**](./internationalization/) | Multi-language application support                                                                             |
| [**Links**](./links/)                               | Short links, click events, on-page click tracking, QR codes, campaign parameters                               |
| [**Migrations**](./migrations/)                     | Schema evolution, migration versioning, boot-time data repair                                                  |
| [**Pages**](./pages/)                               | Routes, components, data views, scripts, SEO, icons, comments, search                                          |
| [**Records API**](./records-api/)                   | CRUD operations, batch processing, filtering, soft delete                                                      |
| [**Security**](./security/)                         | Pre-launch security baseline: SSRF, CSRF, XSS, SQL injection, headers, cookies, secrets                        |
| [**Signatures**](./signatures/)                     | Signing flows: requests, one-time codes, placement, evidence chain, sealing, retention                         |
| [**Tables**](./tables/)                             | Table definitions, field types, relationships, permissions                                                     |
| [**Templates**](./templates/)                       | The library on both databases, structure baselines (each template's own stories are under `../template-apps/`) |
| [**Theming**](./theming/)                           | Design tokens, dark-mode palette, responsive design, animations, theme-aware components                        |

## Quick Links

Key stories of the larger areas. The areas not listed here are reached through the table above.

### Authentication

- [Email & Password Auth](./authentication/email-password-auth.md) - Sign-up and sign-in flows
- [Two-Factor Auth](./authentication/two-factor-auth.md) - TOTP-based 2FA
- [Self-Service API Keys](./authentication/api-keys.md) - User-owned keys, `x-api-key` auth
- [Scoped API Keys](./authentication/scoped-api-keys.md) - Planned: a key that only reads, or reaches only the API or only MCP
- [Device Authorization](./authentication/device-authorization.md) - The CLI signs in with a browser-approved code and receives an API key
- [Desktop Session](./authentication/desktop-session.md) - The desktop app opens an app signed in through its keyed stdin channel, with no HTTP route
- [Desktop Automation Run](./authentication/desktop-automation-run.md) - A manual automation run as the app's owner from the desktop app, on the engine's desktop channel
- [Single Sign-On](./authentication/sso.md) - OIDC and SAML identity providers declared in config, role mapping, domain routing
- [Passkeys](./authentication/passkeys.md) - WebAuthn registration and sign-in, passkey-only admin plane
- [SCIM Provisioning](./authentication/scim.md) - SCIM 2.0 users and groups, deactivation without erasure
- [Magic Link Auth](./authentication/magic-link-auth.md) - Passwordless email links
- [Password Recovery](./authentication/password-recovery.md) - Reset and change password
- [Session Management](./authentication/session-management.md) - Sessions, sign-out, revocation
- [Registration Control](./authentication/registration-control.md) - Open vs admin-only registration
- [Organization Domains](./authentication/organization-domains.md) - A claimed email domain's people sign up and join with its role (`auth.domains`)
- [Access Requests](./authentication/access-requests.md) - A signed-in person asks an administrator to invite someone or to give her a role (`auth.accessRequests`)
- [Anonymous Sign-In](./authentication/anonymous-sign-in.md) - A visitor starts as a guest with a role of her own and keeps what she made when she signs up
- [Phone Sign-In](./authentication/phone-sign-in.md) - Sign-in and a second factor by a code texted through the operator's SMS gateway
- [Wallet Sign-In](./authentication/wallet-sign-in.md) - Sign-in by a message an Ethereum or Solana wallet signs, checked on the server with no chain call
- [Invite Links](./authentication/invite-links.md) - A link with a role and an expiry that lets its holder ask for an invitation (`auth.inviteLinks`)
- [Security Enforcement](./authentication/security-enforcement.md) - Rate limiting, disabled auth
- [Auth Strategies](./authentication/auth-strategies.md) - Authentication strategy configuration
- [Role Definitions](./authentication/role-definitions.md) - Role-based access control definitions
- [Email Templates](./authentication/email-templates.md) - Custom authentication email templates
- [Groups](./authentication/groups.md) - User groups for permission management (Better Auth Teams under the hood)
- [Customer Organisations](./authentication/tenant-organizations.md) - One app serves separate customers, each with its own people and records
- [Organisation Members](./authentication/organization-members.md) - The owner invites, changes roles and removes people of her organisation
- [Choosing and Opening an Organisation](./authentication/organization-pages.md) - Where a person who works in none is sent
- [Organisation Invitation Page](./authentication/organization-invitation-page.md) - Who invites, to what, until when, on the page and in the message
- [A Page Left Open on Another Organisation](./authentication/organization-stale-page.md) - What was typed is kept, and she goes back or starts again
- [What the Organisation Routes Answer a Page](./authentication/organization-answers.md) - Counts, names and words a page needs
- [Command-line Approval Page](./authentication/device-approval-page.md) - The page `sovrium login` opens, drawn by the engine
- [Post-Login Landing](./authentication/post-login-landing.md) - Per-role landing resolution after login (`auth.landingPath`, `roles[].defaultLanding`)
- [Login Page](./authentication/login-page.md) - The app names its own sign-in page (`auth.loginPage`); every engine sign-in redirect follows it
- [Role-Landing Login onSuccess](./authentication/role-landing-on-success.md) - `onSuccess: { type: role-landing }` lands each role on its own `defaultLanding` from one login form
- [Active Scope Session](./authentication/active-scope-session.md) - Cookie-based active-assignment API for multi-tenant switching
- [Admin-Plane Role Guard](./authentication/admin-plane-role-guard.md) - The Better-Auth admin plane admits exactly the roles the `/_admin` console admits (drafted defect)
- [Invitation Lifecycle](./authentication/invitation-lifecycle.md) - List, resend and revoke pending invitations (drafted)
- [No Email Service](./authentication/no-email-service.md) - An app that cannot send emails says so, and gives an administrator the invitation link to pass on
- [OAuth Server Mode](./authentication/oauth-server.md) - Better Auth OAuth-server-mode plugin for issuing OAuth 2.1 tokens to MCP clients (RFC 7591/8414/7009/7662/9728)
- [Scoped Invitations](./authentication/scoped-invitations.md) - A non-admin role can invite users scoped to its own tenant (no escalation, 404 anti-enumeration)

> **Admin-related stories** (bootstrap, user management, impersonation) have been moved to [Business Admin User Stories](../as-business-admin/).

### Tables

- [Table Definition](./tables/table-definition.md) - Define tables and basic configuration
- [Table API](./tables/table-api.md) - Table CRUD API endpoints
- [Table Validation](./tables/table-validation.md) - Table-level validation rules
- [Table Advanced](./tables/table-advanced.md) - Advanced table features
- [Table Indexes](./tables/table-indexes.md) - Database index configuration
- [Derived Indexes](./tables/table-indexes.md) - Planned: the engine indexes what the app reads; only uniqueness stays declared
- [Field Types](./tables/field-types/index.md) - All 45+ field types (text, number, email, etc.)
- [Relationships](./tables/relationships.md) - Linked records, lookups, rollups
- [Permissions](./tables/permissions.md) - RBAC, field-level, record-level access
- [Views](./tables/views.md) - Filtered and sorted views
- [View API Identity](./tables/views-api-identity.md) - Read a view on its own by the id it was declared with, number or word
- [Unique Constraints](./tables/unique-constraints.md) - Single-field unique + composite unique indexes
- [Rate Limiting](./tables/rate-limiting.md) - Table endpoint rate limiting
- [Table Webhooks](./tables/table-webhooks.md) - Outgoing webhooks for table events
- [Table Retention](./tables/table-retention.md) - Delete rows older than a declared window
- [Table Calendar Feed](./tables/table-calendar-feed.md) - Subscribe to a table from Proton, Google or Apple Calendar
- [Record Templates](./tables/record-templates.md) - Start a record from named values and child records, by default or on a schedule
- [Date Dependencies](./tables/date-dependencies.md) - Move the records that follow a record whose end moved
- [Outside Table Sources](./tables/external-sources.md) - A table whose rows live in an outside PostgreSQL or MySQL table, read and written in place

### Records API

- [CRUD Operations](./records-api/crud-operations.md) - Create, read, update, delete
- [Batch Operations](./records-api/batch-operations.md) - Bulk create, update, delete
- [Filtering & Sorting](./records-api/filtering-sorting.md) - Query parameters
- [Soft Delete & Restore](./records-api/soft-delete-restore.md) - Trash and recovery
- [Record History](./records-api/record-history.md) - Audit trail, comments
- [Read State](./records-api/read-state.md) - Per-reader unread counts and the New marker
- [Record Formatting](./records-api/record-formatting.md) - Response formatting
- [Upsert Records](./records-api/upsert-records.md) - Upsert operations
- [Upsert: Merge-Field Permission Gate](./records-api/upsert-merge-field-permission-gate.md) - An unresolvable merge field never bypasses the update-permission check
- [Authorship Metadata](./records-api/authorship-metadata.md) - Record creator and modifier tracking
- [Custom-Named Authorship Fields](./records-api/authorship-custom-named-fields.md) - Stamping created-by/updated-by-typed fields under custom column names
- [Real-Time Subscriptions](./records-api/real-time-subscriptions.md) - WebSocket and SSE real-time record updates
- [Record Listing Query Cost](./records-api/query-cost.md) - N+1 pins: listing costs a constant number of database queries
- [Aggregate Percentiles](./records-api/aggregate-percentiles.md) - p50 to p99 and hour or minute buckets in the aggregate read

### Pages

- [Creating Pages](./pages/creating-pages.md) - Routes, components, scripts, page identifiers
- [Page Components](./pages/page-components.md) - Content components
- [Common Schemas](./pages/common-schemas.md) - Primitive definitions, props, responsive, variables
- [Auth Components](./pages/auth-components.md) - Authentication UI components
- [Auth Form Native Styling](./pages/auth-form-native-styling.md) - Native styling, configurable + localizable auth forms
- [CRUD Components](./pages/crud-components.md) - Create, read, update, delete UI components
- [CRUD Form Native Labels](./pages/crud-form-native-labels.md) - Configurable + localizable CRUD form submit label and field labels
- [Dialog Wrapping a Form](./pages/dialog-wrapping-a-form.md) - Native dialog wrapping a standalone form via formRef
- [Collection Pages](./pages/collection-pages.md) - Dynamic collection-based pages
- [Sitemap](./pages/sitemap.md) - Sitemap generation
- [AI Crawler Policy](./pages/robots-ai-crawlers.md) - robots.txt groups for AI retrieval and training crawlers
- [Redirects](./pages/redirects.md) - `app.redirects` retires a URL with a 301 instead of a 404
- [Redirects — non-localized targets](./pages/redirects-non-localized.md) - `localizeTarget` for targets outside the locale namespace (NOT STARTED)
- [llms.txt](./pages/llms-txt.md) - `/llms.txt` + `/llms-full.txt` auto-generation for AI discovery
- [Accessibility](./pages/accessibility.md) - Page-chrome accessibility (skip link)
- [Command Palette Search](./pages/command-search/index.md) - `/api/command-search` page + contentDir indexing
- [Command Palette Opt-Out](./pages/command-palette.md) - `palette.enabled: false` to suppress the platform Cmd+K palette
- [Navigation Components](./pages/navigation.md) - Navigation UI components
- [Display Components](./pages/display/) - Status indicator, stepper, timeline rail, record description lists
- [Form Controls](./pages/form-controls.md) - Form control components
- [Overlay Components](./pages/overlays.md) - Overlay and modal components

#### Data Components

- [Data Binding](./pages/data-components/data-binding.md) - Dynamic data binding to page components
- [Data Table](./pages/data-components/data-table.md) - Data table display and interaction
- [Data Form](./pages/data-components/data-form.md) - Form components for data entry
- [Data Chart](./pages/data-components/data-chart.md) - Chart and visualization components
- [Data Calendar](./pages/data-components/data-calendar.md) - Calendar view for date-based data
- [Data Gallery](./pages/data-components/data-gallery.md) - Gallery view for visual data
- [Data Kanban](./pages/data-components/data-kanban.md) - Kanban board view
- [Data KPI](./pages/data-components/data-kpi.md) - Key performance indicator cards
- [The Sheet](./pages/data-components/sheet.md) - A `sheet` field edited by a `spreadsheet` component

#### Data Loading

- [Batched Reads](./pages/data-loading/batched-reads.md) - A page asks for all its data in one request

#### Layout

- [Navigation](./pages/layout/navigation.md) - Menus, links, routing
- [Icons](./pages/layout/icons.md) - Lucide icon rendering, sizing, coloring, accessibility
- [Content Blocks](./pages/layout/content-blocks.md) - Rich text, code, alerts, accordions
- [Markdown Pages](./pages/layout/markdown-pages.md) - File-based markdown, markdown page mode, content directories
- [Tabs Container](./pages/layout/tabs-container.md) - Tabbed content containers

#### Media

- [Media Components](./pages/media/media-components.md) - Images, video, audio, embeds

#### Interactivity

- [Interactions](./pages/interactivity/interactions.md) - Page interactions
- [Interactive Patterns](./pages/interactivity/interactive-patterns.md) - User interaction patterns
- [Client-Side Scripts](./pages/interactivity/scripts.md) - Feature flags, external/inline scripts
- [Custom HTML](./pages/interactivity/custom-html.md) - Custom HTML section component

#### Social

- [AI Chat](./design-system/component-types/ai/ai-chat.md) - AI chat section component
- [Comments](./pages/social/comments.md) - Record comments display on pages
- [Public Comments](./pages/social/public-comments.md) - Guest comments, threading, moderation, spam protection
- [Publishing](./pages/access/publishing.md) - Public page sharing

#### Access & Publishing

- [Page Access Control](./pages/access/page-access-control.md) - Page-level access restrictions
- [Publishing](./pages/access/publishing.md) - Page publishing workflow

#### Search

- [Search](./pages/search/index.md) - Search functionality

### Theming

- [Design Tokens](./theming/design-tokens.md) - Colors, type, spacing
- [Dark Color Overrides](./theming/dark-color-overrides.md) - `design.darkColors`, a second palette for the dark scheme across both the `--color-*` and `--sv-*` channels
- [Border Color Default](./theming/border-color-default.md) - A plain `border` class paints in the theme's border colour, not the text colour
- [Body Background Default](./theming/body-background-default.md) - Every page is painted in the theme's background colour, in both schemes
- [Responsive Design](./theming/responsive-design.md) - Breakpoints, mobile-first
- [Animations](./theming/animations.md) - Transitions, keyframes
- [Theme-Aware Components](./theming/theme-aware-components.md) - Components that adapt to theme
- [Theme Toggle](./theming/theme-toggle.md) - Runtime light/dark toggle, persistence, no-FOUC, `design.colorScheme`
- [Theme Token Contrast](./theming/theme-token-contrast.md) - Default token WCAG AA contrast (light + dark)
- [Default Theme Alias Utilities](./theming/default-theme-alias-utilities.md) - shadcn-convention utilities (`*-foreground`, `card`, `muted`) render legibly on the default theme
- [Baselines](./theming/baselines.md) - The kit pixel-locked on the default and under a declared primary colour, behind the snapshot gate

### Internationalization

- [Multi-Language Apps](./internationalization/multi-language-apps.md) - i18n configuration
- [Interpreter UI Strings](./internationalization/interpreter-ui-strings.md) - Interpreter-provided chrome (table create button) localizes to the app language
- [Interpreter UI Strings — Filter Bar and Error States](./internationalization/interpreter-ui-strings-islands.md) - The filter bar's operators and controls, and the data components' failure and missing-binding notices, follow the page language
- [Interpreter UI Strings — Remaining Words](./internationalization/interpreter-ui-strings-remaining-words.md) - The kanban column of cards with no group value, the Load More of a list and a gallery, the months on a chart's date axis and the sign-in form's field messages follow the page language
- [Built-In State Microcopy](./internationalization/built-in-state-microcopy.md) - The data components' own loading, empty and failure lines follow the page language (planned)
- [Translatable Record Content](./internationalization/record-content.md) - A text field keeps one value per declared language, read in the active language and written one language at a time (planned)
- [Per-Language Components](./internationalization/per-language-components.md) - A component's own classes, image, alt text and visibility in each language (planned)
- [Per-Language Publishing and Drafts](./internationalization/per-language-publishing.md) - A page published in some languages, the others drafts previewed on a preview instance (planned)

### CLI

- [Coverage Matrix](./cli/index.md) - All CLI commands with spec + user-story status (US-CLI-001..010)
- [Starting Server](./cli/starting-server.md) - `sovrium start` command
- [Building Static](./cli/building-static.md) - `sovrium build` command
- [Schema Export](./cli/schema-export.md) - `sovrium schema` command
- [Config Validation](./cli/config-validation.md) - `sovrium validate` command
- [Config Validation Report](./cli/config-validation-report.md) - every mistake of a config reported in one run, grouped by file, by `validate`, `start` and `build`
- [Config Validation — Retired Spellings](./cli/config-validation-retired-spellings.md) - a component spelling retired for the shadcn/ui name is refused by name, the message naming what to write instead
- [Config Deprecations](./cli/config-deprecations.md) - a deprecated key still validates for one release, with a warning naming its replacement and removal release
- [Config Contract](./cli/config-contract.md) - `validate`, `start` and `build` agree on what a valid config is
- [Design System Export](./cli/design-system.md) - `sovrium design-system` exports the app's design system for an agent
- [Design System Bundle](./cli/design-system-bundle.md) - `sovrium design-system --format bundle` writes a portable bundle with a rendered component kit
- [Design System Adapters](./cli/design-system-adapters.md) - the bundle carries Claude Design, Figma, Tokens Studio and Style Dictionary files
- [Design System Import](./cli/design-system-import.md) - `sovrium design-system import` converts a design tool's tokens into the `design` key
- [Import: Fetch](./cli/import/fetch.md) - `sovrium import fetch` takes a read-only snapshot of the tool being left, its token read from the environment
- [Import: Tables](./cli/import/tables.md) - `sovrium import` converts another tool's tables into `tables[]`, dry run first
- [Import: Data](./cli/import/data.md) - `sovrium import` writes records to the gitignored `seed/import/` layer, `--apply` seeds them idempotently
- [Import: Automations](./cli/import/automations.md) - `sovrium import` converts n8n, Make, Zapier and Retool workflows into disabled automations with a TODO report
- [Import: Forms](./cli/import/forms.md) - `sovrium import` converts form-builder forms into table-bound forms and their responses into records
- [Import: n8n and Webflow](./cli/import/n8n-webflow.md) - `sovrium import fetch` reads an n8n instance and a Webflow site's forms and webhooks, and no credential URL reaches the config
- [Design System Pages Export](./cli/design-system-pages-export.md) - `--pages` adds the app's pages to the bundle, drawn and mapped node by node
- [Design System Pages Export Robustness](./cli/design-system-pages-export-robustness.md) - the page export stays light on a large seed table and draws a template-looking text as written
- [Design System Pages Adapters](./cli/design-system-pages-adapters.md) - the pages as a Claude Design canvas, a Penpot file and a Figma plugin document
- [Design System Pages Import](./cli/design-system-pages-import.md) - `sovrium design-system import --pages` brings a reworked page back into the config
- [Design System Pages Round Trip](./cli/design-system-pages-round-trip.md) - a Claude Design canvas carries each page's rules and a generated guide, and brings behaviour back too
- [Import: Pages](./cli/import/pages.md) - `sovrium import` turns the pages of a Webflow, Retool classic or Notion export into new pages, wired to nothing and reported
- [Import: Starter Pages](./cli/import/starter-pages.md) - `sovrium import --pages` writes a page per imported table, so the data is in the app and not only in `/_admin`
- [Help Command](./cli/help-command.md) - `sovrium --help` and `sovrium --version`
- [Server Logging](./cli/server-logging.md) - Structured startup and runtime logging
- [Init Command](./cli/init-command.md) - `sovrium init` project scaffolding
- [Templates Command](./cli/templates-command.md) - `sovrium templates` lists the embedded templates, for a person or as JSON
- [Config History](./cli/config-history.md) - `sovrium history` lists, compares and restores every config a server applied
- [Init Without the Demo](./cli/init-no-demo.md) - `sovrium init --template <slug> --no-demo` leaves out the demo a template declares
- [Init Under Git](./cli/init-git.md) - `sovrium init --git` lands the first commit and runs nothing the new project holds
- [Old Template Names](./cli/init-aliases.md) - a retired template name is an unknown template since 0.50; `replaces` says which template took it over
- [Init From a Source](./cli/init-from-source.md) - `sovrium init <dir> --from <tool>:<source>` starts from the template made for that tool, with the tool's data in it
- [Template Migrate Section](./cli/template-migrate-section.md) - a template that takes in a tool's data tells, in its CLAUDE.md and its published README, how to bring that tool's data in
- [CLI Flags](./cli/cli-flags.md) - `--port`, `--hostname`, `--publicDir` flag overrides
- [Serving Static Assets](./cli/serving-static-assets.md) - `sovrium start --publicDir` serves a static dir + live `/sitemap.xml` & `/robots.txt`
- [Server Management](./cli/server-management.md) - `stop`/`restart`/`reload` commands
- [Multi-File Config](./cli/multi-file-config.md) - `$ref` cross-file YAML references
- [Shared Config Folders](./cli/shared-config-folders.md) - `sharedFolders` lets several apps of one repository read a brand kit and shared config (planned)
- [Code Examples](./cli/code-examples.md) - Example configs bundled with CLI binary
- [Per-Template Claude Bundle](./cli/template-claude-bundle.md) - The CLAUDE.md `sovrium init` renders for every template (agent guidance comes from the binary)
- [Template Arbitrary Variants](./cli/template-arbitrary-variants.md) - The shipped templates carry no arbitrary Tailwind variant, held by a drift check
- [Seeding Data](./cli/seeding-data.md) - `sovrium seed` loads `seed/<table>.yaml` with links, rolling dates and three modes
- [Seeding Invitations](./cli/seeding-invitations.md) - `invited: true` in `seed/users.yaml` seeds a pending invitation and prints its link once
- [Seeding Grants](./cli/seeding-grants.md) - `grants` on an account in `seed/users.yaml` gives it access grants over seeded records of the scope tables
- [Development Clock](./cli/dev-clock.md) - `SOVRIUM_DEV_CLOCK` makes a development server answer "today" at a pinned instant
- [Migrate Command](./cli/migrate-command.md) - `sovrium migrate` brings a database forward without booting the app
- [Platform Manual](./cli/docs-command.md) - `sovrium docs` reads the binary's own documentation offline, with option tables expanded from the schema
- [Manual Intent Search](./cli/docs-intent-search.md) - `sovrium docs search` finds the page from a person's own words: word forms, synonyms beside each page, a said typo correction, a plain "nothing", at most 4 KB
- [Render Command](./cli/render-command.md) - `sovrium render <asset>` previews a template asset with its sample data, offline, as an automation would render it
- [Library Catalogue](./cli/library-catalogue.md) - what every block, connection and recipe `sovrium library` ships must satisfy
- [Release Notes](./cli/commands/changelog.md) - `sovrium changelog` prints the public release notes embedded in the binary, offline
- [Third-Party Licenses](./cli/commands/licenses.md) - `sovrium licenses` prints every third-party notice and license text the binary carries, offline
- [Deployment Bundle](./cli/commands/bundle.md) - `sovrium bundle` packages an app into one checksummed archive a host verifies before deploying it
- [CLI Sign-In](./cli/commands/login.md) - `sovrium login` signs the CLI in to a Sovrium Cloud with a browser-approved code and stores an API key
- [Deploy](./cli/commands/deploy.md) - `sovrium deploy` uploads the bundle to a Sovrium Cloud and prints each state until the app is live
- [Desktop Builder](./cli/commands/assist.md) - `sovrium assist` runs the desktop chat editor's builder on stdio, on the typed edit operations only

> Standalone-binary packaging integrity (compile, cross-platform, embedded CLI surface, themed CSS, client/island bundles) is owned by the infrastructure `@packaging` tier — see [Binary Packaging Tier](./infrastructure/binary-packaging-tier.md).

### App Schema

- [App Metadata](./app-schema/app-metadata.md) - Application metadata configuration
- [JSON Schema Generation](./app-schema/json-schema-generation.md) - JSON Schema export from AppSchema
- [Unknown Properties](./app-schema/unknown-properties.md) - How an unrecognised config property is refused, and what the error names

> **Note**: CSV import/export and clipboard operations are built-in behaviours told from the end user's side; see [End User Stories](../as-end-user/).

### API

- [Health Check](./api/health-check.md) - Health check endpoint
- [OpenAPI Documentation](./api/openapi-documentation.md) - OpenAPI schema generation
- [Error Response Contract](./api/error-response-contract.md) - Canonical 4xx/5xx error envelope

### Migrations

- [Schema Evolution](./migrations/schema-evolution.md) - Adding/removing/modifying fields
- [Migration System](./migrations/migration-system.md) - Versioning, rollback, audit
- [Upgrade-Path Idempotency](./migrations/upgrade-path-idempotency.md) - Cross-version re-init safety for pre-existing constraints
- [Scope-Table Upgrade Idempotency](./migrations/scope-table-upgrade-idempotency.md) - Re-init safety for relationship foreign keys against TEXT-keyed scope tables
- [Attachment URL Bucket Backfill](./migrations/attachment-url-bucket-backfill.md) - Boot-time repair of attachment URLs bound to the wrong bucket
- [User Foreign-Key Reconciliation](./migrations/user-foreign-key-reconciliation.md) - Boot-time repair of user-field foreign keys that predate the erasure fix
- [Boot-Time Migration Ordering](./migrations/boot-migration-ordering.md) - Pending migrations apply before any code queries the tables they create
- [Populated Upgrade Path](./migrations/populated-upgrade-path.md) - An upgrade over a database holding real rows preserves, repairs, or refuses on them

### AI

- [AI Infrastructure Overview](./ai/index.md) - Overview of all AI capabilities
- [AI Configuration](./ai/configuration.md) - Provider setup via environment variables
- [AI Eco Provider Routing](./ai/eco-routing.md) - Local-first AI routing via `ECO_AI_PROVIDER_PRECEDENCE` (standing rule R3)
- [Deterministic Structured Answers](./ai/deterministic-structured-answers.md) - Overview: the operator's `AI_MODEL`, temperature 0 for structured answers, and the stories that hold each criterion
- [Speech-to-Text Configuration](./ai/speech-to-text.md) - Operator-run speech endpoint via `STT_*` variables, with fast and accurate tiers
- **AI Fields**: See [Tables > Field Types > AI](./tables/field-types/ai/) (8 files: summary, categorize, tag, extract, generate, translate, sentiment)
- **AI Chat**: [Record Queries](./ai/chat/record-queries.md), [Record Mutations](./ai/chat/record-mutations.md), [Trigger Automations](./ai/chat/trigger-automations.md), [Context Awareness](./ai/chat/context.md), [Streaming](./ai/chat/streaming.md), [Index](./ai/chat/index.md)
- **AI Agents**: [Definitions](./ai/agents/definition.md), [Tools](./ai/agents/tools.md), [Approval](./ai/agents/approval.md), [Schedule](./ai/agents/schedule.md), [Permissions](./ai/agents/permissions.md), [Limits](./ai/agents/limits.md), [Index](./ai/agents/index.md)
- **AI RAG**: [Table Knowledge](./ai/rag/table-knowledge.md), [Document Knowledge](./ai/rag/document-knowledge.md), [Embeddings](./ai/rag/embedding.md), [Per-Agent Knowledge](./ai/rag/per-agent-knowledge.md), [Index](./ai/rag/index.md)
- **AI Memory**: [Conversation History](./ai/memory/conversation-history.md), [Facts](./ai/memory/facts-memory.md)
- **MCP Integration**: [MCP Server](./ai/mcp/server.md), [MCP Client](./ai/mcp/client.md), [MCP Server Auth](./ai/mcp/server-auth-oauth.md)

### Automations

- [Automation Definitions](./automations/automation-definitions.md) - Workflow automation configuration
- [Environment Variables](./automations/environment-variables.md) - Automation environment variable access
- [Runs API](./automations/runs-api.md) - Automation execution history and monitoring
- [Read-only webhook runs](./automations/read-only-runs.md) - A webhook run that only reads is counted, not kept
- [Instance Automations](./automations/instance-automations.md) - Jobs of the operator serving every organisation of the app
- [Template Helpers](./automations/template-helpers.md) - Handlebars template helpers for automations
- [Retry and Failure](./automations/retry-and-failure.md) - Error handling and retry policies
- [Operational Pause](./automations/operational-pause.md) - Runtime pause/resume without editing config
- [Automatic Pause](./automations/operational-pause-auto.md) - Pause after repeated failures, and pause/resume notices
- [Step Metadata](./automations/step-metadata.md) - Read how long an earlier step took, whether it failed, and why
- [Infinite Loop Detection](./automations/safety/infinite-loop-detection.md) - Automation circular-reference protection
- **Triggers**: [Index](./automations/triggers/index.md), [Webhook](./automations/triggers/webhook.md), [Schedule](./automations/triggers/schedule.md), [Record](./automations/triggers/record.md), [Auth](./automations/triggers/auth.md), [Form](./automations/triggers/form.md), [Manual](./automations/triggers/manual.md)
- **Actions**: [Index](./automations/actions/index.md), [Code](./automations/actions/code.md), [Instance](./automations/actions/instance.md), [Crypto Signatures](./automations/actions/crypto-sign-verify.md), [HTTP](./automations/actions/http/index.md), [Email](./automations/actions/email.md), [Email templates & attachments](./automations/actions/email-template-attachments.md), [Document](./automations/actions/document.md), [PDF](./automations/actions/pdf.md), [Filter](./automations/actions/filter.md), [Path](./automations/actions/path.md), [Loop](./automations/actions/loop.md), [Delay](./automations/actions/delay.md), [Approval](./automations/actions/approval.md), [Record/\*](./automations/actions/record/), [Auth/\*](./automations/actions/auth/), [AI](./automations/actions/ai.md), [File](./automations/actions/file.md), [Webhook](./automations/actions/webhook.md), [Automation/\*](./automations/actions/automation/)
- **Connections**: [Index](./automations/connections/index.md), [Configuration](./automations/connections/configuration.md), [OAuth2 Flow](./automations/connections/oauth2-flow.md), [Token Refresh](./automations/connections/token-refresh.md), [Action Auth](./automations/connections/action-auth.md), [Per-User Tokens](./automations/connections/per-user-tokens.md), [Client Credentials](./automations/connections/client-credentials.md), [Custom Params](./automations/connections/custom-params.md)

### Buckets

- [Bucket Configuration](./buckets/configuration.md) - Storage backend and bucket setup
- [Signed URLs](./buckets/signed-urls.md) - Signed URL generation for private files
- [Image Transforms](./buckets/image-transforms.md) - Image transformation and resizing
- [Advanced](./buckets/advanced.md) - Advanced storage features
- [Core Operations](./buckets/core-operations.md) - Core file operations

### Assets

- [Private Assets](./assets/assets.md) - Template, font and image files declared beside the config, read by actions, never served
- [Sample Data](./assets/sample-data.md) - `sampleData` on a template asset, read by previews and never by a run

> **Note**: the developer side of analytics (the event model) is in [`analytics/`](./analytics/); the operator's page analytics is under [Business Admin > Analytics](../as-business-admin/analytics/).
