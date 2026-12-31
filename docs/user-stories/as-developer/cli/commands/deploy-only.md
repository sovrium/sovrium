# `sovrium deploy --only` — Ship One File of a Modular Config

> **Feature Area**: CLI - Operations
> **Command**: `sovrium deploy [config] --only <file> [--app <slug>] [--no-wait]`
> **Source**: `src/cli/commands/deploy.ts`
> **Wire contract**: the deploy request, `deployRequestSchema` in `src/domain/models/api/automations/automations.ts`
> **E2E Specs**: `specs/cli/commands/deploy-only.spec.ts` (stub cloud: `specs/cli/commands/fixtures/cloud-intake.ts`)
> **Decision**: DEC-1540 point 4 and its Amendments A2, A3, A4 (point 4) and A6 (the interim criterion's own regression)
> **Parent story**: `US-CLI-COMMANDS-DEPLOY` (`deploy.md`), which holds the deploy itself

---

## US-CLI-COMMANDS-DEPLOY-ONLY: Deploy one file of a modular config

**As a** developer of a site split into config files,
**I want to** ship one page file without shipping the rest of my project,
**so that** a page I finished goes live while other pages I am still editing stay as they are in production.

### Status

Not available (DEC-1540 Amendment A3 point 1): a whole release carries only the resolved configuration, so no host could rebuild one with a single file replaced, and an archive of one file must never pass as a release. `sovrium deploy` refuses `--only` (point 9). Points 1 to 7 are the shape it takes when it is written.

### Behavior

1. **The named file.** `--only <file>` names a file of the project, relative to the config's directory or absolute inside it. It must be the config file itself or a file a `$ref` of the config reaches; anything else is refused, naming the file and saying that no `$ref` reaches it. A path that leaves the project (`..`, a link pointing outside) is refused, naming it. A name is printed in a refusal as a quoted string.
2. **The graph's own spelling.** The file is named as the config graph spells it: its real path measured from the config's directory, with links, `.` and `..` resolved and the letter case its `$ref` writes, whatever was typed.
3. **Validated here first.** The whole local project is validated exactly as `sovrium validate` validates it; an invalid project prints the report and nothing is sent.
4. **Every whole bundle carries the sources.** A whole `sovrium deploy` (and `sovrium bundle`) carries, beside the resolved `project/app.json`, the config file and every file a `$ref` reaches, as written, under `source/`, each listed in the manifest. No intake reads `source/` as the configuration.
5. **A replacement, never a release.** `--only` sends a manifest of kind `replacement` holding that one file under `source/` and naming `base`, the live release it replaces a file in, read from the host first. Every intake of whole releases refuses it: "This archive replaces one file of a release; it is not a release, so it cannot be validated, applied or opened as one."
6. **Built and checked by the host.** The host builds the release from the base release's sources with the one file replaced, validates it with the app's engine version and applies it as any release, or refuses it with the live release unchanged: a base no longer live, a base release that carries no sources, or a result that does not validate. That half is a Sovrium Cloud capability.
7. **Not with `--seed`, `--from-preview` or a TypeScript config.** Each is refused before anything is built or sent, naming why.
8. **Self-hosted.** Nothing in a self-hosted app accepts a configuration over HTTP. On a self-hosted server, shipping one file is copying that file into place: a server started with `--watch`, or `sovrium reload`, applies it, and the `config-applied` trigger reports it.
9. **Refused for now.** `--only` is part of the flags `sovrium import` reads. `sovrium deploy` refuses it before anything is built or sent: "sovrium deploy --only is not available yet. Deploy the whole config, without --only." (DEC-1540 Amendment A4).

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                | Status |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-DEPLOY-ONLY-001          | `sovrium deploy --only` uploads an archive holding the named file alone, whose manifest names it, and follows the deployment                                             | ⏳     |
| CLI-DEPLOY-ONLY-002          | `--only` naming a file no `$ref` reaches, a file outside the project, or given with `--seed` or `--from-preview` is refused before anything is built or sent, naming why | ⏳     |
| CLI-DEPLOY-ONLY-003          | `--only` names the file as the config spells it, whether it was typed through a link or with `.` and `..` segments                                                       | ⏳     |
| CLI-DEPLOY-ONLY-004          | A whole deploy carries the config file and every file its `$ref`s reach under `source/`, and none the config does not use                                                | ⏳     |
| CLI-DEPLOY-ONLY-005          | Until one file can be deployed alone, `sovrium deploy` refuses `--only`, saying it is not available yet, and sends nothing                                               | ✅     |
| CLI-DEPLOY-ONLY-REGRESSION-2 | Until one file can be deployed alone, a developer asking for one file is refused and deploys the whole site instead                                                      | ✅     |
| CLI-DEPLOY-ONLY-REGRESSION   | A developer ships one page of a modular site, and every refusal holds                                                                                                    | ⏳     |

### Unit contracts

- The manifest check every intake shares requires `project/app.json` of every archive, and refuses a manifest of kind `replacement` with the sentence of point 5 (`sovrium/validateBundle`, `instance/apply`, `sovrium init --from-bundle`).
- The idempotency key of a replacement covers its `base`.

### Implementation References

- CLI: `src/cli/commands/deploy.ts`, `src/cli/commands/deploy-ship.ts`
- Bundle manifest: `src/application/use-cases/server/bundle-manifest.ts`
- Wire contract: `src/domain/models/api/automations/automations.ts` (`deployRequestSchema`)
- On the host: storing each release's sources, a read of the live release's base, the rebuild from the base release with its validation and its three refusals
