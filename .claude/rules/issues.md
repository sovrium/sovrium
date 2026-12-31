---
paths: [".github/**", "scripts/dev/file-issue.ts", "scripts/dev/relabel-issues.ts", "scripts/dev/sync-labels.ts"]
---

# Issues: what goes where, filing and picking up (standing rule)

Decided in [ADR-048](../../docs/architecture/decisions/048-github-issue-taxonomy.md), A3 and A4.
There is **one tracker**, public: GitHub `sovrium/sovrium`. What cannot be written in public is not
an issue: the maintainer handles it privately. **One taxonomy**: a **Type** (`Bug`, `Feature`,
`Task`) and exactly one label per required axis, from `.github/labels.yml`. Agents, contributors
and users' own AI go through the same shape: the issue form for the kind, with its **Agent brief**.

**Filing still needs the maintainer's go**, except where a standing authorisation exists (the
release-manager's deferred findings, filed on GitHub). A contributor files from the GitHub form:
`issues:file` is the maintainer's, its labels need triage rights (DEC-2029).
`issue-triager` has three standing writes, (a), (b) and (e), listed in the agent. **(e)**:
"add a typed public issue to the Roadmap Project and set its Target field", no status move, no
closing (§8). Any other tracker write needs the maintainer's go per batch.

## 1. Is it a public issue? (decide first, every time)

It is exactly ONE of; read **top to bottom and stop at the first that matches**:

| Class | Where | The test |
|---|---|---|
| **security** | a private **draft GHSA** on `sovrium/sovrium` — never an issue | Anything an attacker could use: a bypass, a leak, an injection, missing authorisation. §2 |
| **host** | reported to the maintainer with its evidence; no agent files it | A runner machine, a forge, DNS, TLS, backups, any host |
| **private** | handled privately by the maintainer: tell him, file nothing | It cannot be understood, or acted on, without something this repository does not say: a customer's name or situation, the company's own business, its own apps or their production data |
| **public** | GitHub **`sovrium/sovrium`** | Everything else about the engine: product behaviour, specs, docs, gates, scripts, CI, the agents' own instructions |

**Tie-breakers** (public versus private):

1. **Try to write it for a stranger first.** "A tenant's import fails on a 40k-row CSV" is public
   once written as "an import fails on a 40k-row CSV"; only what
   that rewrite cannot remove is private (a customer-specific commitment, a figure of the business).
2. **A defect met in a customer's situation is still filed**, rewritten: the issue is complete on
   its own.
3. **Internal tooling is public work.** A spec gap, a flaky gate or a missing doc is an issue a
   contributor may take.
4. **In doubt, do not file: ask the maintainer.** Publishing later is a rewrite; un-publishing is
   impossible.

`file-issue.ts` files on that one tracker and refuses a `--tracker` of any other name, so a text
meant to stay private is never published by a stale command.

## 2. The security fork

A vulnerability is **never** an issue, never a comment, never a commit
message. It is a **private draft security advisory** on `sovrium/sovrium`: severity (CVSS),
CWE, affected versions, reproduction. `bun run issues:file -- --kind security` prints the
route. The package is always `sovrium`: a desktop shell vulnerability goes there too, its
summary starting with `Desktop app:` (why: detail page §2).
Never publish an advisory without the maintainer's go. `release-manager` holds a standing
authorisation to CREATE the private draft advisory for a vulnerability found
during a release run, and to CLOSE a draft whose fix is in a published tag; publishing stays
the maintainer's. `domain:security` is for public hardening FEATURES only.

## 3. Filing

**Only two doors.** An agent in ANY repository (this one, or a business app's) files an
engine issue through `bun run issues:file` here, or through the GitHub form address in a browser;
never through `gh issue create`, the REST API or an MCP tool, which produce untyped, unlabelled
issues. **Invoke the `filing-an-issue` skill before filing**: the procedure (dedupe and what each
kind of hit means, the axes, the kind's form with its Agent brief, the scrub, the dry run) is there.
What binds:

- **Dedupe first**, open and closed. An open match gets a comment carrying
  the new facts, never a second issue.
- **The Agent brief is written**: numbered Given/When/Then acceptance criteria, the affected
  paths, the verification, out of scope. `status:ready` only with all four.
- **Scrub.** The script refuses anything shaped like a secret. An issue also carries no agent name, no
  customer or business context, and nothing the `Public Content` gate refuses in the tree (a private host or repository, a home path, a person's address, an advisory id). Paths and
  ids of this repository are welcome: a spec to turn green is named by its file and its id.
- **Dry run, then `--apply`**; never work around a scrub refusal. Duplicates:
  [`docs/architecture/issues.md`](../../docs/architecture/issues.md) §3.

## 4. Commenting on an existing issue

A later fact about an issue that already exists ("Seen again while preparing vX.Y.Z", a new
reproduction) is a comment, never a second issue:
`bun run issues:file -- --comment <N> --body-file <comment.md>`, dry run
then `--apply`, after the same scrub. Comments are posted once (a hidden marker; detail page
§4), so re-running an interrupted `--apply` is safe. A security fact never goes in a
comment.

## 5. Bulk changes: the relabel CSV

Every bulk change to existing issues (relabel, rewrite, close, sub-issue) goes through one
reviewed CSV and `bun run issues:relabel -- --csv <file>`: the dry run first,
then `--apply` with the maintainer's go for that batch. Never hand-run `gh` or an API call for it.
Columns, step order, re-apply: the header of `scripts/dev/relabel-issues.ts`, then the detail
page's §5.

## 6. Picking up an issue

Start only from `status:ready` (or a maintainer instruction). Read an issue
with `bun run issues:brief <N>`: it refuses text the maintainer did not accept. It names no agent;
route it here, from its `domain:` and the `src/` paths in its brief:

| `domain:` | Owner (who starts) | Where to look first |
|---|---|---|
| any product domain with a spec directory (`tables`, `pages`, `automations`, `cli`, `api`, `forms`, …) | Bug: `product-specs-architect` writes or extends the RED spec, then `spec-implementer` turns it GREEN. Feature: `product-specs-architect` (story, schema, spec) first | `specs/<domain>/`, `docs/user-stories/`, the brief's paths |
| `admin` | `product-surface-pilot` (loop owner) for console UI/UX/copy; capability work: `product-specs-architect` → `spec-implementer` | `specs/admin/`, `src/admin/`, `src/presentation/islands/admin/` |
| `templates` | `product-surface-pilot` (loop owner); their specs and stories are `product-specs-architect`'s | `specs/templates/<slug>/`, `src/templates/<slug>/` |
| `security` (a hardening feature, never a vulnerability) | `product-specs-architect` for the spec, `spec-implementer` for GREEN; `codebase-refactor-auditor` for an audit of existing code | `specs/security/` |
| `docs` | `product-specs-architect` for the prose (annotations, `*.docs.md`, `src/docs/`); `repo-toolchain-architect` for the generators and gates | `src/docs/`, the fragment by the code |
| `toolchain` | `repo-toolchain-architect` | `scripts/`, `eslint/`, `.github/` |
| `desktop` | `product-surface-pilot` (loop owner) for flow/UX/copy; `spec-implementer` for `desktop/src/`; `repo-toolchain-architect` for `src-tauri/`, build, deps | `desktop/` and its CI |

A pure refactor or architecture task in any domain is `codebase-refactor-auditor`'s.

Then:

- Reproduce on current `main` first. Already fixed: close it as completed, naming the commit or
  release.
- **`Closes #N`** (or `Fixes #N`) in the fix's commit body closes the issue when the commit reaches
  `main`.
- **`status:ready`**: on an outside issue, the maintainer alone, whatever the go. On one his account
  wrote, also an agent with his go, or `issue-triager` under (a).
- A wrong section of the brief is corrected ON the issue, for the next reader. On an issue someone
  else wrote, editing the body accepts its text, so it takes the same go (detail page §10).

## 7. Labels and the triage workflow

The labels are synced by `bun run issues:sync-labels`; every script write needs
`--apply` and the maintainer's go. A new `specs/` directory, domain, kind, Type or form field is a
change to `.github/labels.yml` first; `Issue Taxonomy Drift` names every other file that must follow (`docs/architecture/claude-md/how-to-change.md`
§12). Archived labels and what `.github/workflows/issue-triage.yml` sets: §7 of the detail page.

## 8. Roadmap board

The public "Sovrium Roadmap" board shows `sovrium/sovrium` issues only (never an advisory), with one field, Target (`Next release` or `Later`),
and status from the `status:` labels. Its only standing write is `issue-triager`'s (e). Views and
workflows: §8 of the detail page.
