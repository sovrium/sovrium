# US-ADMIN-DASHBOARD-OVERVIEW-RELEASE-STATUS: The Overview says when the engine needs an upgrade

> **Feature Area**: Native Admin Dashboard — the console Overview (`/_admin`), its attention list and its Instance card
> **Schema**: `src/domain/models/api/admin/overview/attention.ts`
> **E2E Specs**: `specs/admin/dashboard/overview-release-status.spec.ts`
> **Status**: `[x]` Implemented

## Overview

`US-ADMIN-DASHBOARD-OVERVIEW` owns the Overview and is at the size one story may hold; this story owns what the page says about the engine's own releases. [DEC-1751](../../../decisions.md) computes the status once a day; DEC-2012 says how the console shows it.

| Status            | Row in "What needs you"                                                         | Badge beside the version |
| ----------------- | ------------------------------------------------------------------------------- | ------------------------ |
| Security update   | `Security alerts` and their count, drawn first, with the advisories page linked | `Security alert`         |
| Update available  | `New version available`, no count, with the newest release linked               | `Update available`       |
| Unknown           | None                                                                            | `Updates not checked`    |
| Up to date        | None                                                                            | None                     |
| No check was made | None                                                                            | None                     |

A security alert or an update outlives a check that fails: an advisory does not stop covering a version because GitHub did not answer. The row and its badge stay, and the second line says, before the command, "The last check failed, so this comes from an earlier one." An alert is lifted only by a check that read the advisories and found none covering this version, or by running another version. Up to date never outlives a failed check: it becomes unknown.

A row's second line names the versions and ends with the command that upgrades this kind of install. It is composed by the server in the operator's language; the page prints it. There is no upgrade button: the console never replaces the engine it runs on.

## US-ADMIN-DASHBOARD-OVERVIEW-RELEASE-STATUS: The Overview says when the engine needs an upgrade

**As a** console operator, **I want to** see on the first page that a newer engine exists, and above all that the one I run has a published vulnerability, **so that** I upgrade in time without watching a server log.

### Acceptance Criteria

| Spec ID                                            | Criterion                                                                                                                                                                                                                                                                               | Status |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-OVERVIEW-054                       | When a newer engine release exists, one row says which, which one runs and the command that upgrades this install, and links to what changed. The Version cell carries "Update available". An advisory that does not cover the running version raises no alert                          | ✅     |
| ADMIN-DASHBOARD-OVERVIEW-055                       | When published advisories cover the running version, the first row counts them, names the three gravest with the release that fixes each, says how many more there are, and links to the advisories. It replaces the ordinary update row, and the Version cell carries "Security alert" | ✅     |
| ADMIN-DASHBOARD-OVERVIEW-056                       | An advisory no release fixes yet is a security alert that says so and gives no upgrade command, even on the newest release                                                                                                                                                              | ✅     |
| ADMIN-DASHBOARD-OVERVIEW-057                       | On the newest release with no covering advisory, no row and no badge is drawn, and the page can say nothing needs attention                                                                                                                                                             | ✅     |
| ADMIN-DASHBOARD-OVERVIEW-058                       | When the check failed, the Version cell says "Updates not checked". No row is drawn, the instance is not called degraded, and nothing claims it is up to date                                                                                                                           | ✅     |
| ADMIN-DASHBOARD-OVERVIEW-059                       | When a newer release exists but the advisories could not be read, the row says they could not be checked, and still says it after a restart                                                                                                                                             | ✅     |
| ADMIN-DASHBOARD-OVERVIEW-060                       | With `SOVRIUM_UPDATE_CHECK=off` or `SOVRIUM_DISABLE_NETWORK=1`, the page says nothing about releases, a result kept from an earlier start included, and the release host is asked nothing                                                                                               | ✅     |
| ADMIN-DASHBOARD-OVERVIEW-061                       | A restart within 24 hours keeps the last result, up to date and failed ones included, dated from the same check, without asking again                                                                                                                                                   | ✅     |
| ADMIN-DASHBOARD-OVERVIEW-062                       | Opening the Overview or reading the instance never asks the release host: the first check's two requests are the only ones                                                                                                                                                              | ✅     |
| ADMIN-DASHBOARD-OVERVIEW-063                       | The rows, their details, the severities and the badges read in the operator's console language                                                                                                                                                                                          | ✅     |
| ADMIN-DASHBOARD-OVERVIEW-064                       | The command is the one that upgrades this kind of install: a container is told to pull the image. The server the desktop app runs says nothing and asks nothing, since the app updates itself                                                                                           | ✅     |
| ADMIN-DASHBOARD-OVERVIEW-065                       | A visitor, a member and a viewer get 404 from both the attention and the instance reads, with no engine version and no advisory in the answer                                                                                                                                           | ✅     |
| ADMIN-DASHBOARD-OVERVIEW-066                       | A security alert outlives a check that fails, or that reads the newest release and not the advisories: the row, its count and its badge stay, and the row says the last check failed. A check that reads the advisories and finds none covering this version lifts it                   | ✅     |
| ADMIN-DASHBOARD-OVERVIEW-067                       | A newer release outlives a check that fails, and its row says the last check failed. An instance that was up to date does not: it reads "Updates not checked"                                                                                                                           | ✅     |
| ADMIN-DASHBOARD-OVERVIEW-RELEASE-STATUS-REGRESSION | An operator learns from the Overview that the engine needs an upgrade, that it does not, or that nobody could tell, and nobody else learns any of it                                                                                                                                    | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                    | Spec file                                               |
| ---------------------------------------------------------------- | ------------------------------------------------------- |
| ADMIN-DASHBOARD-OVERVIEW-054 … -067 + -RELEASE-STATUS-REGRESSION | `specs/admin/dashboard/overview-release-status.spec.ts` |

### Implementation References

- **API Schema**: `src/domain/models/api/admin/overview/attention.ts` (the five release keys), `src/domain/models/api/admin/instance/instance.ts` (`releaseStatusLevelSchema`)
- **Status**: `src/domain/kernel/identity/release-status.ts`; what stands after a failed check, `src/domain/kernel/identity/release-finding.ts`; the check a server makes and keeps, `src/infrastructure/process/release-check.ts`, behind the port `src/application/ports/services/engine-releases.ts`; the rows, `src/application/use-cases/admin/attention-release.ts`
- **Surface**: `src/admin/config/components/console-dashboard-content.template.json`
- **Not observable here**: the check that repeats each day while the server runs. A unit test on the check's clock and kept-file seams pins it (`src/infrastructure/process/release-check.test.ts`)
- **Sibling story**: `US-ADMIN-DASHBOARD-OVERVIEW` in `overview.md`
