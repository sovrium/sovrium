# Project context, stack and vendored source — detail

> The long form of the root `AGENTS.md` sections Project Context, Quick Reference and Core Stack. Moved verbatim out of the root `CLAUDE.md` on 2026-09-26, which keeps the summary, the version lines the release and drift gates stamp, and the Core Stack table; this is the prose, read on demand. Version numbers deliberately stay in `CLAUDE.md` only, where `Bun Version Drift` and `Doc Version Header Drift` hold them.

## Vision, status and monetization

**Vision**: Sovrium is a **configuration-as-code interpreter** (its own category — not no-code, not an in-app editor): it reads a config file and generates + runs a complete app plus its operational admin tooling. The self-hosted product is **config-code-only** with a **read-only operational data console** — the Admin Space never edits configuration (see [ADR-022](../../architecture/decisions/022-admin-dashboard-operational-data-console.md)). Founder decision **2026-09-18**: it also ships as a **free desktop app** in which a non-technical person edits that config file with **their own AI** (Claude Desktop/Code, Cursor — Sovrium handles no AI keys, ships no model), over a **stdio-only, default-off** config MCP — [ADR-036](../../architecture/decisions/036-desktop-app-local-development-environment.md), authorised by [ADR-022 A8](../../architecture/decisions/022-admin-dashboard-operational-data-console.md#a8-2026-09-22--the-config-mcp-and-the-desktop-shell-settings-page-extends-d2). **That is still config-code-only**: those tools write the FILE and the ordinary watcher applies it. Founder decision **2026-12-15** ([ADR-092](../../architecture/decisions/092-desktop-ai-chat-editor.md)): the hero is a **non-technical person working through an AI**, and the desktop app becomes a full **AI chat editor** (chat on the left, the live app on the right) driving a **local open model** (guided Ollama first, then Sovrium's own signed runtime downloaded on first use), **the person's own key** (kept in the OS keychain, handed to the builder process only), or paid **Sovrium Cloud AI**. Every AI edits through **typed edit operations** (business terms in, engine-written config out; the weakest supported model is the design target), and whole-file write is the escape hatch; every edit is still a FILE write through the guarded writer. There is still **no visual config editor anywhere**, **no AI config editor outside the desktop app** (nothing in `/_admin` edits config), and still **no config mutation over HTTP** in the self-hosted product. The canonical vision is [`docs/vision/VISION.md`](../../vision/VISION.md), the public product record.
**Current Status**: Feature-complete MVP — ~24 feature domains spec-complete (tables with 40+ field types, pages, automations, auth/RBAC, AI fields + agents, buckets, analytics, CLI) with the E2E spec suite green. **A standing set of specs are still unimplemented `test.fixme()` placeholders.** This line deliberately carries **no number** — the previous one read `32` against a real count of `76` and had drifted by more than a factor of two, while the "recount rather than trust this" caveat next to it went unread. Count it yourself: `grep -rE "^\s*test\.fixme\(" specs/ | wc -l`. Remaining work is **production hardening** (e.g. cross-dialect numeric coercion, ALTER-path schema evolution), not net-new features.
**Monetization**: The engine is **free forever** in self-hosted mode (config-code-only + data-only Admin Space) — and so are the **desktop app**, its **AI chat editor**, and the **local-model or own-key AI loop** it runs, because [ADR-020](../../architecture/decisions/020-monetization-free-selfhost-paid-hosting.md) **D1 requires it**: D1 forbids gating operator-side compute and names BYO-LLM assistance in its own enumeration. Paid offerings sit _around_ the engine — **Sovrium Cloud** (managed hosting + domains, **team** editing, no-install onboarding, **managed** AI with no key to bring (also offered as a provider inside the desktop app), **hosted AI editing over remote MCP** for web chat assistants, backups/rollback; re-enumerated 2026-12-15 by ADR-092, which withdrew the hosted visual editor), **Sovrium Partner** (implementation/migration services), **Sovrium Builder** (membership). The line is **whose compute runs it**, never what the feature is called: _your_ file on _your_ machine with _your_ key is free; Sovrium's machines and Sovrium's labour are paid. Two bans, as restated 2026-12-15: **never a visual config editor**, anywhere, and **no AI config editor outside the desktop app** (never in the server binary's HTTP surface, never in `/_admin`); and **never a config-mutation transport over HTTP** in the self-hosted product. "Put online" opens the Sovrium Cloud waiting list, with "Host it yourself" as its own free link (ADR-092 A1). _(This line read "the config-EDITING UI/MCP belongs to paid Cloud" until 2026-09-18 — right about the hosted editor, wrong about the local MCP, which D1 always required to be free.)_
**Distribution**: Standalone binary (primary), **free desktop app** (Tauri 2 window + tray, macOS/Windows/Linux, downloaded from sovrium.com, supervising the same binary as a sidecar — **shipped in 0.26.0** (2026-09-23), with `sovrium mcp` serving the config tools over stdio and the write tools off unless `MCP_CONFIG_WRITE=1`: [ADR-036](../../architecture/decisions/036-desktop-app-local-development-environment.md)), Docker, Homebrew. npm package is **deprecated**.
**Config Types**: shipped **inside the binary** and written out by `sovrium types` (`sovrium.d.ts` + `tsconfig.json`) — an ambient `declare module 'sovrium'` exporting `AppConfig`, so a `.ts` config needs no `package.json`, no `node_modules`, no install. The `@sovrium/types` npm package is **retired** (no longer published by CI; existing versions stay up, since unpublishing breaks every lockfile naming it). The build input for that embedded declaration is `src/index.ts`: `scripts/build/build-types.ts` resolves its type exports into a zero-dependency `.d.ts`, and `scripts/build/generate-embedded-config-types.ts` wraps it as `declare module 'sovrium'` into `src/infrastructure/assets/embedded-config-types.generated.ts` (`bun run build:types` runs the first step only; `build:binary` runs both).

## `tsc` on PATH is TypeScript 7

> **⚠️ The typecheck is `bun check`; `tsc` on PATH is TypeScript 7; TypeScript 6 is for emit only.** Since [ADR-044](../decisions/044-bun-check-typecheck-gate.md) the TypeScript gate (`bun run typecheck`, the quality `TypeScript` step, CI's `Type check`) is `bun check --no-pretty`, Bun's port of the TypeScript 7 checker. It reads `tsconfig.json`, which dropped `baseUrl` so TypeScript 7 can parse it. `@effect/tsgo` (the Effect Diagnostics gate) only discovers a compiler whose major version is ≥ 7, so TypeScript 7 is installed alongside as the npm alias `@typescript/native`, and its `bin.tsc` wins the binlink: `bunx tsc`, `bun tsc` and a bare `tsc` all run 7.0.2. That gives the same answer as `bun check` for `--noEmit`, but it is the wrong compiler for any emit. **Every TypeScript 6 invocation (Declaration Emit, the release `.d.ts`, `build-types.ts`) addresses the binary by path: `./node_modules/typescript/bin/tsc`** (`TSC_BIN` in `scripts/lib/typescript-check-outcome.ts`), **always with `NODE_OPTIONS=--max-old-space-size=12288`** (`tscChildEnv()`), because at Node's default heap a whole-repo invocation dies with `JavaScript heap out of memory`. TypeScript itself stays at 6 because TS 7 deletes the JS compiler API that `action-handlers/code.ts` (`ts.createProgram`) and `typescript-eslint` (peer `<6.1.0`) both require. See [ADR-027](../../architecture/decisions/027-effect-diagnostics-via-tsgo.md).

## Vendored source

The upstream source of **five** foundational dependencies is not in the repository: `bun run vendor:fetch`
brings it into a gitignored `vendor/`, at the versions installed
([ADR-031](../../architecture/decisions/031-vendor-foundational-dependencies-as-squashed-subtrees.md)).
Read paths, commands and rules: [core-stack.md](core-stack.md#vendored-source-read-paths).

The curated docs (`effect.md`, `better-auth.md`, `drizzle.md`, `hono.md`, `bun.md`) remain
authoritative for _how Sovrium uses_ these libraries; the fetched source is for what upstream
actually does.

## Quick reference and commands (moved from the root `CLAUDE.md`, 2026-12-04)

The root file keeps the Version, License, Change Date and Runtime lines (stamped by
`scripts/release/release.ts` and read by `Bun Version Drift`), the two monetization bans and the
command traps. This is the rest of what it said, verbatim where it was a fact:

- **Project**: Sovrium (repo `package.json` name: "sovrium", deprecated on npm). **Legal entity**:
  ESSENTIAL SERVICES (copyright holder and trademark owner).
- **License**: BSL 1.1, free to use, including to build and sell your own applications; prevents
  offering Sovrium itself as a hosting or app-building platform (a Competing Offering,
  [ADR-075](../decisions/075-licence-grant-permits-applications-restricts-competing-platforms.md));
  becomes Apache 2.0 automatically on the Change Date.
- **Monetization**: the config-mutation ban holds because a deploy is a file written by another
  principal ([ADR-041](../decisions/041-sovrium-cloud-fleet-systemd-per-app.md)).
- **Tenancy**: one instance is one app, one config, one database. It has one Better Auth
  organisation by default, and many customer organisations when the config declares them
  ([ADR-185](../decisions/185-customer-organisations-on-better-auth.md)): customers are data, and
  never have a config of their own. Sovrium Cloud still runs one process per app (ADR-041).
- **Version**: a `release:` commit triggers CI, which bumps and tags; the manual override is
  `scripts/release/release.ts`.
- **Entry points**: CLI `src/cli/index.ts` (`bun run start` / `sovrium`); library `src/index.ts`
  (development only).
- **Live console preview** (for spec and user-story authoring): `bun run app:admin` boots the
  operator console (`src/admin/preview.ts`) live for the Playwright MCP; `bun run app:clean` resets
  its `.sovrium/` data dir; a template boots with `bun run app:template <slug>`. A business app
  is maintained in its own repository ([ADR-038](../decisions/038-business-apps-leave-the-engine-repo.md)).
  Ports, sign-in trap and workflow: `.claude/rules/app-preview.md`.

The root file's former command block (scripts are listed in `package.json`; these carry a trap):

```bash
bun run src/cli/index.ts schema | validate app.yaml | types | init ./my-app --typescript
bun test:unit                      # Unit tests (PATTERN FILTER: .test.ts .test.tsx only)

# E2E — scoped to the change (.claude/rules/e2e-scope.md; the wrapper exits 2 on a path-less run):
bun test:e2e -- <spec file> --grep <ID>   # while iterating
bun test:e2e:domain <dir>          # END of a change, only if runtime behaviour changed; one per touched specs/<dir>; >60 files refused
# The full suite (test:e2e:regression / :spec / bare test:e2e / test:all) is release-manager's ALONE, once per cut:
#   SOVRIUM_FULL_REGRESSION=1 bun test:e2e:regression   — never set that variable yourself.
# Snapshot baselines are minted ONLY by update-snapshots.yml on the Linux runner; e2e-run refuses an update off Linux.

bun run quality                    # Tier 1: code quality with smart E2E detection
bun run progress                   # Tier 2: specs + user stories + SPEC-PROGRESS.md
bun run check:all                  # Both: quality && progress --strict

bun run test:cleanup               # Kill THIS worktree's zombie Bun processes (cwd-scoped); `-- --all` is machine-wide and UNSAFE
bun run build:types / build:skills # Embedded config types / Agent Skills payload
bun run db:generate / migrate / push / studio / check  # (no `drop`: drizzle-kit v1 removed it)
bun run license                    # Copyright headers
bun run lint / lint:fix            # --max-warnings 0, matching the gate
bun run design:review              # On-demand rendered-UI anti-pattern scan (NOT in quality)

# Release: push a "release: publish" commit (CI bumps, tags; GitHub Actions builds binaries).
# NOTHING is published to npm. Manual override (emergencies only): bun run release patch --message "..."
bun run analyze-commits --dry-run  # Preview what CI would release
```
