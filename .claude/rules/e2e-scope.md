# E2E scope: run by domain, never the whole suite (standing rule)

Run the specs a change reaches. Detail: `docs/architecture/e2e-scope.md`.

| When | Who | Command |
|---|---|---|
| Iterating | every agent, lanes too | `bun test:e2e -- <spec file> --grep <ID>` |
| End of a change, only if runtime behaviour changed | a solo agent | `bun test:e2e:domain <dir> --wait` per touched domain |
| End of a programme of lanes | the router alone, on the integration branch | the same, per directory of every `TOUCHED DOMAINS:` |
| End of any change | a solo agent or router, once | `bun run quality --wait` (change-scoped Smart E2E) |
| A read, island, write, navigation, automation, export, admission or SQL | the agent; the router at the end | `bun run perf:check --counts [--shape <name>] --wait` |
| Release preflight, once per cut | `release-manager` alone | `SOVRIUM_FULL_REGRESSION=1 bun test:e2e:regression --wait` |

A domain is a `specs/` directory without the prefix (`tables/views`); `--suggest` proposes them;
one over 60 `@regression` files is refused: pick a subdirectory it lists.

**Never, outside the release-manager's preflight:**

- `bun test:e2e` with no path, `bun test:e2e:regression`, `bun test:e2e:spec`, `bun test:all`
- `bun test:e2e -- specs` or `-- specs/<dir>` (a directory is a sweep: `test:e2e:domain`)
- Playwright called directly, or the `@perf` specs by hand
- setting `SOVRIUM_FULL_REGRESSION=1` yourself

`scripts/dev/e2e-run.ts` exits 2 on the script forms and a second `--`; a hook denies
the last two to all but `release-manager`. Docs or tooling no spec runs: run nothing.
One E2E run per worktree: a second's teardown kills the first's servers.
