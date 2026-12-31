# Boot the operator console and sign in before writing a spec on it.

> Generated from [`.claude/rules/app-preview.md`](../../../.claude/rules/app-preview.md) by `bun run build:agent-instructions`. Do not edit this copy: change the source, then run that command.
>
> **Applies** when you touch `src/admin/**`, `specs/admin/console/**`, `docs/user-stories/as-business-admin/admin/console/**`.
>
> An agent named here is a role: its prompt is `.claude/agents/<name>.md`. Without subagents, play one role at a time.

The operator console only: a business app boots from its own repository, with its own commands
([ADR-038](../../architecture/decisions/038-business-apps-leave-the-engine-repo.md)).

## Live Console Preview (for spec/US authoring)

Boot the operator console live, then drive it with the **Playwright MCP**
(its `browser_*` tools) to write E2E specs (`specs/admin/console/`) and user stories
(`docs/user-stories/as-business-admin/admin/console/`) against **observed** behavior instead of
guessing. The command runs the live CLI from source (`src/cli/index.ts`) on a deterministic port
with an isolated, gitignored data dir (`.sovrium/` — SQLite DB + lock + storage — beside
`src/admin/preview.ts`), so it never collides with `playwright test` servers. A template boots the
same way with `bun run app:template <slug>`, which also loads the template's `seed/` records once
per data dir, after creating the preview admin the dev-mode panel shows; every seeded account signs in
with that admin's password. `--no-seed` skips the records, `--fresh` deletes that one template's
data dir first; the ordering and its reason are in the header of `scripts/dev/app-template.ts`.

```bash
bun run app:admin      # src/admin  → http://localhost:5005  (--watch) — the OPERATOR CONSOLE itself, booted standalone
bun run app:clean      # rm -rf src/admin/.sovrium src/templates/*/.sovrium
```

`app:clean` covers the console's data dir and any template booted for a walkthrough. Each is
gitignored and exists only once its app has been booted, so the command is a no-op on the ones
you never started — which is also why the fence above is the only place the `.sovrium` paths are
spelled out here: naming one in prose would be naming a directory that does not exist in a fresh
checkout, and `Path Reference Drift` is right to refuse it. Read the real list off the
`app:clean` script in `package.json` rather than from this fence.

**The admin preview boots `src/admin/preview.ts`, not `app.ts` — sign in before reading a
console page.** `app.ts` deliberately declares no `auth:` key, because it is frozen into the
embedded preset, whose host app supplies the sign-in. Booting it directly therefore gives a console
nobody can sign into: no `/api/auth/*` handler is mounted at all, so every `/api/admin/*` read
answers 404 — while the PAGES still render 200 with their empty states, which reads as a console
with no data rather than a console with no session. `preview.ts` is `app.ts` spread with one
`emailAndPassword` strategy and `allowSignUp: false`; sign in at `localhost:5005/login` with the `AUTH_ADMIN_*`
credentials from `src/admin/.env.example`. Editing `config/design.ts` still hot-reloads — the
watcher follows the wrapper's whole graph.

**Workflow**: `bun run app:admin` → Playwright MCP `browser_navigate` to `http://localhost:5005`
→ sign in → `browser_snapshot` to read the live DOM → edit `src/admin/config/**` (hot-reloads on
save) → re-navigate to confirm → write/update the spec in `specs/admin/console/`. This is the live
loop the `product-specs-architect` agent should use when authoring console specs and US.
