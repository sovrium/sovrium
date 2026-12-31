# Documentation Index

> **Import Strategy**: Only import documentation files when you're actively working on related features. This on-demand approach reduces token usage by 60-80%.

> **Note on Syntax**: This document uses `@docs/` syntax optimized for Claude Code AI consumption. This is **NOT a TypeScript path alias** (only `@/*` is configured in tsconfig.json). Human developers should interpret `@docs/` as the `docs/` directory in the project root.
>
> **Example**: `@docs/infrastructure/runtime/bun.md` → `docs/infrastructure/runtime/bun.md`

---

## Product Vision & Roadmap

- `docs/vision/VISION.md` - Canonical vision (the source of truth)
- `@SPEC-PROGRESS.md` - Test coverage progress, TDD automation stats, and actionable next steps

## Contributing

- `CONTRIBUTING.md` - Quick start, the four kinds of pull request, the gates, the licence of a contribution
- `docs/contributing/developing-with-agents.md` - The guide: plan and review first, one owning agent per part, the product rules, two contributions followed from start to finish, tool notes
- `AGENTS.md` - The instructions every AI coding agent starts from; `CLAUDE.md` imports it
- `docs/contributing/guards.md` - What each Claude Code hook refuses, and the command that finds the same mistake in another tool
- `docs/contributing/rules/`, `docs/contributing/playbooks/` - Generated copies of `.claude/rules/` and `.claude/skills/` for other tools (`bun run build:agent-instructions`)
- `docs/infrastructure/dev/contributor-setup.md` - `bun run setup`, `bun run doctor`, the clone's role and what it changes, the dev container
- `docs/architecture/issues.md` - How an issue becomes `status:ready`, and why its text must be the maintainer's (section 10)
- `docs/architecture/claude-md/how-to-change.md` - How to change X (rows 1–17): per common change (field type, component, action, API route, CLI verb, library entry, docs fragment, env var, drift check, template, license notice, issue label, audit-log action, data binding kind, island, write path, read-model kind), the files to touch, the gate that proves it, the owning agent

## User Stories & Requirements

- `@docs/user-stories/README.md` - User story documentation overview and structure
- `@docs/user-stories/as-developer/README.md` - Developer user stories (authentication, tables, records, pages, theming, i18n, CLI, migrations)
- `@docs/user-stories/as-business-admin/admin/console/` - Operator console user stories (a business app keeps its stories in its own repository, ADR-038)

## Infrastructure

### Runtime & Language
- `@docs/infrastructure/runtime/bun.md` - Bun runtime & package manager
- `@docs/infrastructure/language/typescript.md` - TypeScript configuration

### Frameworks & Core
- `@docs/infrastructure/framework/effect.md` - Effect.ts patterns (Effect Schema for server validation)
- `@docs/infrastructure/framework/hono.md` - Hono web framework
- `@docs/infrastructure/api/hono-rpc-openapi.md` - Hono RPC client + OpenAPI documentation (dual-track pattern)
- `@docs/infrastructure/api/zod-hono-openapi.md` - Effect Schema -> OpenAPI (the adapter, component hoisting, 3.0-dialect transforms)
- `@docs/infrastructure/api/scalar-api-reference.md` - Scalar API Reference (interactive API documentation UI)
- `@docs/infrastructure/framework/better-auth.md` - Authentication
- `@docs/infrastructure/database/drizzle.md` - Drizzle ORM

### UI & Frontend
- `@docs/infrastructure/ui/react.md` - React 19 patterns
- `@docs/infrastructure/ui/shadcn.md` - shadcn/ui, the design system (ADR-045): the registry snapshot, transformer and generator, the anatomy rule, copied vs depended-on, its gates
- `@docs/infrastructure/ui/base-ui.md` - Headless UI primitives (dialog, menu, select, popover, tooltip); shadcn's default primitive library
- `@docs/infrastructure/ui/tailwind.md` - Tailwind CSS
- `@docs/infrastructure/ui/tanstack-query.md` - TanStack Query
- `@docs/infrastructure/ui/tanstack-table.md` - TanStack Table
- `@docs/infrastructure/ui/lucide-react.md` - Icon library (dynamic icon resolution from app schema)
- `@docs/infrastructure/ui/dnd-kit.md` - Drag and drop toolkit (Kanban boards, sortable lists)
- `@docs/infrastructure/ui/react-day-picker.md` - Calendar and date-range picking
- `@docs/infrastructure/ui/fullcalendar.md` - Calendar views (month/week/day scheduling)
- `@docs/infrastructure/ui/recharts.md` - Charts (recharts through shadcn's chart anatomy, ChartConfig; lazy-only)
- `@docs/infrastructure/ui/codemirror.md` - Code editor (syntax highlighting, `code` field type)
- `@docs/infrastructure/ui/tiptap.md` - Rich text editor (WYSIWYG, ProseMirror, `rich-text` field type)

### CSS & Styling
- `@docs/infrastructure/css/css-compiler.md` - Programmatic Tailwind CSS generation
- `@docs/infrastructure/css/postcss.md` - PostCSS transformation pipeline (required by Tailwind v4)

### Email
- `@docs/infrastructure/email/nodemailer.md` - Nodemailer SMTP email client (transporter, Effect service, Better Auth integration)
- `@docs/infrastructure/email/mailpit.md` - Local email testing with web UI (local SMTP server)

### Documents
- `@docs/infrastructure/documents/rendering-libraries.md` - In-binary document libraries (resvg-wasm SVG→PNG, `@cantoo/pdf-lib`, juice), the WASM embedding pattern and the compiled-binary non-ASCII trap (ADR-040)

### Authentication (Extended)
- `@docs/infrastructure/auth/organization-plugin.md` - Better Auth organization plugin (1 app = 1 org, configurable teams)

### Storage
- `@docs/infrastructure/storage/storage-service.md` - S3/local/bytea storage adapters (MinIO for testing)

### AI & LLM
- `@docs/infrastructure/ai/ai-service.md` - AI provider adapters (Anthropic, OpenAI, Ollama)
- `@docs/infrastructure/ai/rag-pipeline.md` - RAG: embeddings, pgvector, knowledge sources
- `@docs/infrastructure/ai/mcp-integration.md` - Model Context Protocol server/client

### Automations
- `@docs/infrastructure/automations/automation-engine.md` - Trigger/action lifecycle, cron scheduling
- `@docs/infrastructure/automations/template-engine.md` - Variable interpolation with Handlebars

### Real-Time
- `@docs/infrastructure/realtime/realtime-service.md` - WebSocket/SSE via Hono built-in

### Webhooks
- `@docs/infrastructure/webhooks/webhook-service.md` - Outgoing delivery, retry, HMAC signing

### Search
- `@docs/infrastructure/search/search-service.md` - PostgreSQL FTS + trigram (pg_trgm)

### Parsing
- `@docs/infrastructure/parsing/yaml.md` - YAML parsing (native `Bun.YAML`) for CLI configuration files

### Dependency Management
- `@docs/infrastructure/dependency-sustainability.md` - Dependency fact sheets (versions, licenses, funding, alternatives, migration effort)

### Quality & Testing
- `@docs/infrastructure/quality/eslint.md` - ESLint linting
- `@docs/infrastructure/quality/bun-fmt.md` - `bun fmt`, the repository formatter (ADR-049)
- `@docs/infrastructure/quality/bun-lint.md` - `bun lint`, the lint gate's first pass, and the narrow typed ESLint pass (ADR-159)
- `@docs/infrastructure/quality/prettier.md` - Prettier, now a runtime library of the binary and the shared config format
- `@docs/infrastructure/quality/knip.md` - Dead code detection
- `@docs/infrastructure/quality/design-system-review.md` - On-demand design-system anti-pattern scan (`bun run design:review`, Impeccable URL mode — NOT in `bun run quality`)
- `@docs/infrastructure/quality/impeccable.md` - Impeccable design skill: the one vendored copy, its config, the removed hook, and the refresh recipe held by Impeccable Version Drift
- `@docs/infrastructure/testing/bun-test.md` - Unit testing
- `@docs/infrastructure/testing/playwright.md` - E2E testing
- `@docs/infrastructure/testing/testcontainers.md` - Docker-based test database isolation
- `@docs/infrastructure/testing/claude-plugin-eval.md` - `claude plugin eval` suites of the shipped skills: layout, scaffolds, config-MCP mocks, the zero-cost load check
- `@docs/infrastructure/testing/axe-core.md` - Automated WCAG 2 A/AA + 2.1 AA sweep (`@axe-core/playwright`) for the RGAA gate spec
- `@docs/architecture/testing-strategy/15-authentication-testing-strategy.md` - Separate auth method test files (Bearer token, API key)
- `@docs/architecture/testing-strategy/18-fixture-quick-reference.md` - Agent-facing fixture guide (all test helpers + patterns)

### CI/CD & Release
- `@docs/infrastructure/cicd/workflows.md` - GitHub Actions: what each workflow answers, the required checks, runner size, action pins
- `@docs/infrastructure/release/release-script.md` - Release system (automated CI + manual override `bun run release`)
- `@docs/infrastructure/release/verifying-downloads.md` - Checking a download: fail-closed checksums in install.sh / `sovrium update`, `gh attestation verify`, Docker provenance + SBOM
- `@docs/infrastructure/release/dependency-graph.md` - Why a Dependabot alert stays open on a patched tree: the release-time dependency snapshot, the frozen static graph of 0.40–0.44, the three reads that diagnose it
- `@docs/infrastructure/release/desktop-release-checklist.md` - Cutting a release with desktop installers: per-lane checks, unsigned-install expectations, updater-key custody

## Architecture

### Core Architecture Patterns

- `.claude/rules/e2e-scope.md` - **Which E2E to run**: one file while iterating, `bun test:e2e:domain <dir>` at the end of a change, the full suite for `release-manager` only (`SOVRIUM_FULL_REGRESSION=1`). Always loaded; the mechanics (argument order, time budgets, `@perf`, picking a domain) are `docs/architecture/e2e-scope.md`
- `.claude/rules/parallel-gates.md` - **Who runs the heavy gates when lanes run in parallel**: `GATE MODE: lane` lanes run cheap checks and report `TOUCHED DOMAINS:`; the router runs quality and the domain sweeps once, on an integration branch; the shared machine-wide lock and `--wait`. Always loaded; rationale and lock detail in `docs/architecture/parallel-gates.md`, the procedures in the `briefing-a-lane` and `integrate-lanes` skills
- `.claude/rules/data-loading.md` - **Data loading, the engine's job** (ADR-067, ADR-068): what never enters the schema, and the checklist for adding a read, an island, a write, an automation action, a read model or navigation, each rule marked with whether it is true yet; `bun run perf:check`. A binding core that auto-loads under the presentation, application use-case, page and API model, realtime, cache and database trees, the data-loading, perf and records-API specs and `docs/user-stories/**`; the full text, same section numbers, is `docs/architecture/data-loading.md`
- `docs/architecture/quality-gates.md` - **Every quality gate's contract**: one paragraph per gate (rationale, failure contract, skip flag), read on demand; a red gate prints `Contract: docs/architecture/quality-gates.md:<line>`. `.claude/rules/quality-gates.md` is its path-scoped stub
- `.claude/rules/layout.md` - **Where a file goes**: the `src/` and `scripts/` decision trees, layer manifests, feature slugs and their folds, kernel topics, island tiers, file shapes, capabilities and pins. A binding core that auto-loads under `src/**`, `scripts/**` and `eslint/**`; the full text, same headings (the generated file-shapes table included), is `docs/architecture/layout.md`; the data behind it is `eslint/layout.ts`
- `@docs/architecture/functional-programming.md` - FP principles
- `@docs/architecture/layer-based-architecture.md` - Layered architecture
- `@docs/architecture/naming-conventions.md` - Comprehensive naming conventions (files, variables, functions, classes, types)
- `@docs/architecture/file-naming-conventions.md` - Detailed file naming guide
- `@docs/architecture/api-conventions.md` - Convention-based API routing
- `@docs/architecture/testing-strategy.md` - F.I.R.S.T principles
- `@docs/architecture/performance-optimization.md` - **Where performance rules live** (pointer page): data loading in `.claude/rules/data-loading.md` and ADR-067 to ADR-071, measuring in `docs/infrastructure/testing/performance-check.md`; the old React memoisation guide is retired
- `@docs/architecture/security-best-practices.md` - Security guidelines
- `@docs/architecture/dependency-risk-assessment.md` - Vendor risk, coupling analysis, contingency plans
- `@docs/architecture/laws/README.md` - Laws of Software Engineering (56 named laws — Conway, DRY, YAGNI, Hyrum, Pareto — one file per law)

### Architectural Decision Records (ADRs)

- `@docs/architecture/decisions/001-validation-library-split.md` - ADR 001: superseded; Effect Schema is the only validation library
- `@docs/architecture/decisions/002-domain-feature-isolation.md` - ADR 002: Domain feature isolation patterns
- `@docs/architecture/decisions/003-runtime-sql-migrations.md` - ADR 003: Runtime SQL migration generation from JSON config
- `@docs/architecture/decisions/004-presentation-layer-feature-based-structure.md` - ADR 004: Presentation layer feature-based structure
- `@docs/architecture/decisions/005-authorization-strategy.md` - ADR 005: Authorization strategy for table APIs (RBAC + field-level permissions)
- `@docs/architecture/decisions/006-table-permission-configuration.md` - ADR 006: Table permission configuration storage and management (Proposed)
- `@docs/architecture/decisions/007-soft-delete-by-default.md` - ADR 007: Soft delete by default for all tables
- `@docs/architecture/decisions/008-console-logging-policy.md` - ADR 008: Console logging policy
- `@docs/architecture/decisions/009-effect-schema-in-domain-layer.md` - ADR 009: Effect Schema in the domain layer
- `@docs/architecture/decisions/010-testing-trophy-strategy.md` - ADR 010: Testing Trophy strategy
- `@docs/architecture/decisions/011-mcp-custom-implementation.md` - ADR 011: MCP custom implementation (superseded by ADR 029)
- `@docs/architecture/decisions/012-admin-dashboard-read-api.md` - ADR 012: Admin dashboard read API
- `@docs/architecture/decisions/013-ecoconception-as-platform-property.md` - ADR 013: Ecoconception as a platform property
- `@docs/architecture/decisions/014-groups-as-canonical-term.md` - ADR 014: Groups as the canonical term
- `@docs/architecture/decisions/015-packaging-tier-binary-testing.md` - ADR 015: Packaging-tier binary testing
- `@docs/architecture/decisions/016-dynamic-table-id-shape-alignment.md` - ADR 016: Dynamic table ID shape alignment
- `@docs/architecture/decisions/017-cross-island-event-bus.md` - ADR 017: Cross-island event bus
- `@docs/architecture/decisions/018-table-permissions-as-schema-config.md` - ADR 018: Table permissions as schema config
- `@docs/architecture/decisions/019-eslint-architectural-exceptions.md` - ADR 019: ESLint architectural exceptions
- `@docs/architecture/decisions/029-better-auth-mcp-and-sdk-v2.md` - ADR 029: Adopt `@better-auth/mcp` + MCP SDK v2 (supersedes ADR 011)
- `docs/architecture/decisions/067-engine-owns-data-loading-page-data-plan.md` - ADR 067: The engine owns data loading, through a page data plan (Proposed)
- `docs/architecture/decisions/068-write-refresh-contract-and-engine-navigation.md` - ADR 068: The write-refresh contract and engine-owned navigation (Proposed)
- `docs/architecture/decisions/071-declarative-read-models.md` - ADR 071: Declarative read models, and what becomes of `dataSource.system` (Proposed)
- (ADRs 020-028 and 030-031 are listed in `@docs/architecture/decisions/README.md`, the canonical index)

### Cross-Cutting Architecture Patterns

- `docs/architecture/patterns/page-data-plan.md` - The page data plan: one planned read per page, compiled at boot, run once as the caller, head phase and streamed sections, seeded islands (design stage, ADR-067)
- `docs/architecture/patterns/write-refresh-contract.md` - The write-refresh contract: mutation id, row-filtered write receipt, `applyWrite`, the concerned-element table (design stage, ADR-068)
- `docs/architecture/patterns/read-set-caching.md` - Read-set caching: an answer kept in server memory until a write touches what it read, and how another process's write reaches it (ADR-070)
- `docs/architecture/patterns/engine-navigation.md` - Engine navigation: in-page navigation on every page, shell regions, prefetch, the memory-only visited-page cache, regions mode (design stage, ADR-068)
- `docs/architecture/patterns/harness-context.md` - Harness context: where an instruction to Claude Code lives (always-loaded line, path-scoped rule, skill, script or hook), the context budgets, the `.claude/skills/` conventions and their maintenance (owned by `repo-toolchain-architect`); the budgets are held by the `Instruction Budget` gate against `scripts/baselines/instruction-budget.json`
- `docs/architecture/patterns/declarative-read-models.md` - Declarative read models: a named cross-table read run as the caller, the query kind and the read-only code bridge, the 404 ladder, the binding (design stage, ADR-071)
- `@docs/architecture/patterns/bounded-database-fan-out.md` - Concurrency width against the shared connection pool; why an Effect timeout is not back-pressure
- `@docs/architecture/patterns/config-driven-schema-generation.md` - Config-driven database schema generation pattern
- `@docs/architecture/patterns/database-access-strategy.md` - Hybrid database access (Drizzle ORM for internal tables, manual SQL for user tables)
- `@docs/architecture/patterns/internal-table-naming-convention.md` - Internal table naming with `_sovrium_` prefix for namespace isolation
- `@docs/architecture/patterns/soft-delete-by-default.md` - Soft delete by default (Airtable-style trash/restore UX)
- `@docs/architecture/patterns/theming-architecture.md` - Domain-driven CSS compilation with Tailwind @theme directive; the default design source (shadcn/ui's pinned registry snapshot, ADR-045) and the self-hosted fonts rule
- `@docs/architecture/patterns/voice-and-microcopy.md` - The copy doctrine (ADR-045 D8): the four moments, tone, the vocabulary palette
- `@docs/architecture/patterns/reference-prose.md` - How the in-binary manual is written: placement (ADR-035 D1), the shape of a fragment, voice, defaults and env vars, public-prose bans, the pre-merge review checklist
- `@docs/architecture/patterns/i18n-centralized-translations.md` - Centralized translations with config-driven i18n
- `@docs/architecture/patterns/terminal-language.md` - The terminal binding of ADR-024: four output modes, the closed `✓ ⚠ →` glyph set, the fact+guidance contract, the POSIX `sh` binding that `install.sh` obeys, and (§13) the toolchain binding that makes `bun run quality`, `bun run progress` and every script under `scripts/**` speak the same language as the product CLI

## Development Workflows

- `@docs/infrastructure/dependency-bump-checklist.md` - What to check before and after bumping each dependency
- `@docs/infrastructure/quality/knip-forward-prep.md` - When an unused export is kept on purpose, and how to audit it
- `@docs/legal/` - GDPR templates (DPA, privacy policy, sub-processors, security.txt)
- `@.claude/SKILLS.md` - Skills reference (autonomous utilities for validation, translation, and code quality)

---

## Usage Examples

### Working with Authentication
```
Import: @docs/infrastructure/framework/better-auth.md
```

### Working with Forms
```
Import: @docs/infrastructure/ui/base-ui.md
Import: @docs/infrastructure/ui/tailwind.md
```
(Forms are hand-rolled — `react-hook-form` was removed 2026-09-03, zero imports.
`base-ui.md` § Form Validation documents the real pattern. The form's own checks
are a UX affordance only: the server re-validates every request with
`effectValidator`, so a form is never the last line of defence.)

### Working with API Routes
```
Import: @docs/infrastructure/framework/hono.md
Import: @docs/infrastructure/api/hono-rpc-openapi.md
```

### Working with Database
```
Import: @docs/infrastructure/database/drizzle.md
Import: @docs/architecture/patterns/database-access-strategy.md
Import: @docs/architecture/patterns/internal-table-naming-convention.md
Import: @docs/architecture/layer-based-architecture.md
Import: @docs/architecture/decisions/003-runtime-sql-migrations.md
Import: @docs/architecture/patterns/config-driven-schema-generation.md
```

### Working with Schemas & Validation
```
Import: @docs/infrastructure/framework/effect.md
Import: @docs/user-stories/as-developer/tables/field-types/index.md
```

### Working with CLI Configuration
```
Import: @docs/infrastructure/parsing/yaml.md
```
