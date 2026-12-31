# CLI Command Coverage Matrix

> **Feature Area**: CLI - Command Surface Inventory
> **Source**: `src/cli/index.ts` (top-level dispatcher), `src/cli/commands/` (handlers), `src/cli/commands/admin.ts`, `src/cli/commands/secret.ts`, `src/cli/commands/update.ts`
> **E2E Specs**: `specs/cli/`

---

## Overview

This document is the inventory of the commands the `sovrium` CLI binary exposes. It maps each command to its user story and to the E2E specs under `specs/cli/` that validate its behaviour. The handlers are in `src/cli/commands/`.

---

## Commands

### Run

| Command                               | User Story                                 | Spec(s)                                                                                                                              |
| ------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `sovrium start [config]`              | [US-CLI-COMMANDS-START](commands/start.md) | `specs/cli/commands/start.spec.ts`, `specs/cli/starting-server/`, `specs/cli/server-management.spec.ts`, `specs/cli/server-logging/` |
| `sovrium stop` / `restart` / `reload` | [Server management](server-management.md)  | `specs/cli/server-management.spec.ts`                                                                                                |
| `sovrium dev [config]`                | [US-CLI-COMMANDS-DEV](commands/dev.md)     | `specs/cli/commands/dev.spec.ts`                                                                                                     |
| `sovrium history [config]`            | [US-CLI-CONFIG-HISTORY](config-history.md) | `specs/cli/config-history.spec.ts`                                                                                                   |
| `sovrium build [config]`              | [US-CLI-COMMANDS-BUILD](commands/build.md) | `specs/cli/building-static.spec.ts` (binary mode in `specs/infrastructure/binary-packaging-tier/cli-command-parity.spec.ts`)         |

`stop`, `restart` and `reload` share the domain (server lifecycle) and the spec file of `start`, so they have no story of their own.

### Project

| Command                         | User Story                                               | Spec(s)                                                                                                                   |
| ------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `sovrium init [dir]`            | [US-CLI-COMMANDS-INIT](commands/init.md)                 | `specs/cli/init-command.spec.ts`, `specs/cli/commands/init.spec.ts`                                                       |
| `sovrium templates`             | [US-CLI-TEMPLATES-COMMAND](templates-command.md)         | `specs/cli/templates-command.spec.ts`                                                                                     |
| `sovrium schema`                | [US-CLI-COMMANDS-SCHEMA](commands/schema.md)             | `specs/cli/schema-export.spec.ts`                                                                                         |
| `sovrium client [config]`       | [US-CLI-COMMANDS-CLIENT](commands/client.md)             | `specs/cli/commands/client.spec.ts`                                                                                       |
| `sovrium skills`                | [US-CLI-COMMANDS-SKILLS](commands/skills.md)             | `specs/cli/commands/skills.spec.ts`                                                                                       |
| `sovrium validate <config>`     | [US-CLI-COMMANDS-VALIDATE](commands/validate.md)         | `specs/cli/config-validation.spec.ts`, `specs/cli/commands/validate.spec.ts`                                              |
| `sovrium advise [config]`       | [US-CLI-COMMANDS-ADVISE](commands/advise.md)             | `specs/cli/commands/advise.spec.ts`                                                                                       |
| `sovrium check <config>`        | [US-CLI-COMMANDS-CHECK](commands/check.md)               | `specs/cli/commands/check.spec.ts`                                                                                        |
| `sovrium render <asset>`        | [US-CLI-RENDER-COMMAND](render-command.md)               | `specs/cli/render-command.spec.ts`                                                                                        |
| `sovrium design-system`         | [US-CLI-DESIGN-SYSTEM](design-system.md)                 | `specs/cli/design-system.spec.ts`                                                                                         |
| `sovrium import <file\|dir>`    | [Import stories](import/README.md)                       | `specs/cli/import/`                                                                                                       |
| `sovrium docs [address]`        | [US-CLI-DOCS-COMMAND](docs-command.md)                   | `specs/cli/docs-command.spec.ts`                                                                                          |
| `sovrium changelog [version]`   | [US-CLI-COMMANDS-CHANGELOG](commands/changelog.md)       | `specs/cli/commands/changelog.spec.ts`                                                                                    |
| `sovrium licenses`              | [US-CLI-COMMANDS-LICENSES](commands/licenses.md)         | `specs/cli/commands/licenses.spec.ts`                                                                                     |
| `sovrium report`                | [US-CLI-COMMANDS-REPORT](commands/report.md)             | `specs/cli/commands/report.spec.ts`                                                                                       |
| `sovrium library <verb>`        | [US-CLI-COMMANDS-LIBRARY](commands/library.md)           | `specs/cli/commands/library.spec.ts`                                                                                      |
| `sovrium add [<resource>]`      | [US-CLI-COMMANDS-ADD](commands/add.md)                   | `specs/cli/commands/add.spec.ts`                                                                                          |
| `sovrium seed [config]`         | [US-CLI-COMMANDS-SEED](commands/seed.md)                 | `specs/cli/commands/seed.spec.ts`, `specs/cli/seeding-data.spec.ts`                                                       |
| `sovrium migrate [config]`      | [US-CLI-MIGRATE-COMMAND](migrate-command.md)             | `specs/cli/migrate-command.spec.ts`                                                                                       |
| `sovrium reindex [config]`      | [US-CLI-COMMANDS-REINDEX](commands/reindex.md)           | `specs/cli/commands/reindex.spec.ts`                                                                                      |
| `sovrium automations <verb>`    | [US-CLI-COMMANDS-AUTOMATIONS](commands/automations.md)   | `specs/cli/commands/automations.spec.ts`                                                                                  |
| `sovrium translations <verb>`   | [US-CLI-COMMANDS-TRANSLATIONS](commands/translations.md) | `specs/cli/commands/translations.spec.ts`                                                                                 |
| `sovrium bundle [config]`       | [US-CLI-COMMANDS-BUNDLE](commands/bundle.md)             | `specs/cli/commands/bundle.spec.ts`                                                                                       |
| `sovrium mcp [--project <dir>]` | [US-CLI-COMMANDS-MCP](commands/mcp.md)                   | `specs/cli/commands/mcp.spec.ts` (binary mode in `specs/infrastructure/binary-packaging-tier/cli-command-parity.spec.ts`) |
| `sovrium op <operation>`        | [US-CLI-COMMANDS-OP](commands/op.md)                     | `specs/cli/commands/op.spec.ts`                                                                                           |
| `sovrium assist --apps <list>`  | [US-CLI-COMMANDS-ASSIST](commands/assist.md)             | `specs/cli/commands/assist.spec.ts`                                                                                       |

### Operate

| Command                                | User Story                                                                                                                 | Spec(s)                                                                                  |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `sovrium admin create <email>`         | [US-CLI-COMMANDS-ADMIN](commands/admin.md)                                                                                 | `specs/cli/commands/admin.spec.ts`                                                       |
| `sovrium secret <verb>`                | [US-CLI-COMMANDS-SECRET](commands/secret.md)                                                                               | `specs/cli/commands/secret.spec.ts`                                                      |
| `sovrium signature <verb>`             | [US-CLI-COMMANDS-SIGNATURE-VERIFY](commands/signature-verify.md)                                                           | `specs/cli/commands/signature-verify.spec.ts`                                            |
| `sovrium backup` / `sovrium restore`   | [US-CLI-COMMANDS-BACKUP-RESTORE](commands/backup-restore.md)                                                               | `specs/cli/commands/backup-restore.spec.ts`                                              |
| `sovrium usage [config]`               | [US-CLI-COMMANDS-USAGE](commands/usage.md)                                                                                 | `specs/cli/commands/usage.spec.ts`                                                       |
| `sovrium storage <verb>`               | [US-CLI-COMMANDS-STORAGE-OWED](commands/storage-owed.md), [US-CLI-COMMANDS-STORAGE-TRANSFER](commands/storage-transfer.md) | `specs/cli/commands/storage-owed.spec.ts`, `specs/cli/commands/storage-transfer.spec.ts` |
| `sovrium update`                       | [US-CLI-COMMANDS-UPDATE](commands/update.md)                                                                               | `specs/cli/commands/update.spec.ts`                                                      |
| `sovrium login`                        | [US-CLI-COMMANDS-LOGIN](commands/login.md)                                                                                 | `specs/cli/commands/login.spec.ts`                                                       |
| `sovrium deploy [config]`              | [US-CLI-COMMANDS-DEPLOY](commands/deploy.md)                                                                               | `specs/cli/commands/deploy.spec.ts`                                                      |
| `sovrium preview [config]`             | [US-CLI-COMMANDS-PREVIEW](commands/preview.md)                                                                             | `specs/cli/commands/preview.spec.ts`                                                     |
| `sovrium env <verb>`                   | [US-CLI-COMMANDS-ENV](commands/env.md)                                                                                     | `specs/cli/commands/env.spec.ts`                                                         |
| `sovrium --help` / `-h` / `help`       | [US-CLI-COMMANDS-HELP](commands/help.md)                                                                                   | `specs/cli/help-command.spec.ts`                                                         |
| `sovrium --version` / `-v` / `version` | [US-CLI-COMMANDS-VERSION](commands/version.md)                                                                             | `specs/cli/help-command.spec.ts`                                                         |

A new command adds its row here.

---

## Cross-References

### Adjacent CLI documentation

- [`sovrium docs`](docs-command.md) — the platform manual that ships inside the binary, read offline
- [`sovrium design-system`](design-system.md) — the app's own design rules, exported beside its config
- [Template Claude bundle](template-claude-bundle.md) — the `CLAUDE.md` every template checks in; agent guidance comes from the binary, as skills and the config editor agent file `sovrium skills` writes
- [`sovrium skills`](commands/skills.md) — the eleven agent skills the binary writes into a project (`sovrium-app`, `sovrium-data-model`, `sovrium-pages`, `sovrium-design`, `sovrium-automations`, `sovrium-security`, `sovrium-performance`, `sovrium-seo-geo`, `sovrium-agents`, `sovrium-report-issue`, `sovrium-translate`)
- [Binary packaging integrity](../infrastructure/binary-packaging-tier.md) — how `bun build --compile` produces the binary and how its embedded payload is verified (`@packaging` tier)
- [Building static sites](building-static.md) — output of `sovrium build`
- [CLI flags](cli-flags.md) — shared flag parsing (`--port`, `--hostname`, `--publicDir`)
- [Code examples](code-examples.md) — runnable examples shipped with the CLI
- [Config validation](config-validation.md) — schema decode path used by `validate` and implicitly by `start`/`build`
- [Help command](help-command.md) — text content rendered by `--help`
- [Init command](init-command.md) — full template scaffolding behavior
- [Multi-file config](multi-file-config.md) — `$ref` resolution across YAML/JSON/TS
- [Schema export](schema-export.md) — JSON Schema generation behavior
- [Server logging](server-logging.md) — log formats produced by `start`
- [Server management](server-management.md) — lock file + lifecycle behavior of `start`/`stop`/`restart`/`reload`
- [Starting server](starting-server.md) — parent story for the `start` command family
