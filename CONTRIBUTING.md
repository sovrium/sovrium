# Contributing to Sovrium

**Tell us what is wrong or missing, and we build the fix.** Some reports are declined, and no date is
promised. You need no code for this: open an issue from
[the forms](https://github.com/sovrium/sovrium/issues/new/choose), or ask the AI you build your app with
to prepare it.

Anyone can also contribute code: fork the repository, create a branch, open a pull request against
`main`. You need no certification and no account with us. Work starts from an issue the maintainer has
marked ready, and anyone can propose one.

The recommended way is Claude Code with the agents in this repository, which is how the maintainer
works. Other AI tools and work by hand are welcome, and go through the same gates.

## Quick start

Install [Bun](https://bun.sh), the [GitHub CLI](https://cli.github.com) and
[Claude Code](https://code.claude.com/docs), then:

```bash
gh repo fork sovrium/sovrium --clone
cd sovrium
bun run setup
claude
```

`bun run setup` checks your Bun version, installs the dependencies and the test browser, picks free
test ports, and declares your clone a contributor's. It asks for no secret and no account. If
something looks wrong later, `bun run doctor` names the problem and its fix.

Pick an issue labelled
[`status:ready`](https://github.com/sovrium/sovrium/issues?q=is%3Aopen+label%3Astatus%3Aready), and
in Claude Code:

```text
/contribute 123     checks the issue, creates a worktree, starts in plan mode
/open-pr            runs the gates, writes the report, opens the pull request from your fork
```

## Three rules

1. **Plan and review before any work.** No code before a plan you have read and corrected.
2. **Work through the repository's agents.** Each part of the code has one owning agent.
3. **Follow the product rules.** A feature is as simple, accessible, fast and safe as it can be, for
   people and for AI.

[Developing Sovrium with AI agents](docs/contributing/developing-with-agents.md) gives the reason
and an example for each, with two contributions followed from start to finish.

## Four ways to contribute

Each contribution is one of these four, and a pull request never holds two of them. That keeps every
review short enough for one maintainer.

| Rung | What you open                                                                                                                                                                                                                                                                                      | Agent that does the work                                                |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 1    | An **issue** with a complete Agent brief. No code                                                                                                                                                                                                                                                  | `product-specs-architect`                                               |
| 2    | The user story, its acceptance criterion, the schema option if there is one, and a failing (**RED**) test                                                                                                                                                                                          | `product-specs-architect`                                               |
| 3    | The code that turns that test **GREEN**, with its manual page                                                                                                                                                                                                                                      | `spec-implementer`, then `codebase-refactor-auditor`                    |
| 4    | A change to the **harness**: `.claude/`, `AGENTS.md`, `CLAUDE.md`, the copies other tools read (`GEMINI.md`, `.cursor/`, `.github/copilot-instructions.md`, `docs/contributing/rules/`, `docs/contributing/playbooks/`), `scripts/lib/agent-instructions/`, `scripts/hooks/`, `.github/workflows/` | `repo-toolchain-architect`, or `agent-maintainer` for an agent's prompt |

**Work with no behaviour to specify is rung 3 too**: a refactor, a script, a correction to the manual.
It has no test to turn GREEN. The agent that owns the files does it
([which one](docs/contributing/developing-with-agents.md#rule-2-work-through-the-repositorys-agents)),
and the gates prove it.

You may start with any of the four. One issue goes through 1, 2 and 3 in that order, and the person can
change at each step. Some tests are already written and wait for rung 3. They are marked `test.fixme`. To
count them:

```bash
grep -rE "^\s*test\.fixme\(" specs/ | wc -l
```

Rung 4 is separate because those files steer every later session and every CI run. A check refuses a
pull request that mixes them with anything else.

For rungs 2, 3 and 4:

- **Start from a `status:ready` issue.** The label means the maintainer accepted the work and its
  brief is complete. The description names it on a line of its own, `Issue: #123`, and a required
  check, `Ready Issue`, refuses a pull request that names none.
- **Work in a worktree**: `bun run worktree new fix/<slug>`.
- **Use [Conventional Commits](https://www.conventionalcommits.org).** `feat:`, `fix:` and `perf:`
  lines on product code become release notes, so write them for someone who has never seen the
  repository.
- **Documentation ships with the behaviour**, in the same commit
  ([contract](.claude/DOCS-SYNC.md)).

To find your way around, start with [the architecture index](docs/architecture/INDEX.md),
[where a file goes](docs/architecture/layout.md) and
[how to change X](docs/architecture/claude-md/how-to-change.md).

## The gates

| Where                   | What runs                                                                                                                                    |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Your machine            | `bun run gates:lane`: format, lint, types, drift checks, unused code, unit tests. While you work, the one spec you are changing              |
| CI, on the pull request | The same, plus the end-to-end suite and the performance counts when the change can reach them, a secret scan and a check for private content |

The full type check and the Effect diagnostics want 16 GB of memory or more. On a smaller machine a
gate may be killed, and `gates:lane` reports it as `UNKNOWN`: say so in the pull request and let CI
run it. End-to-end tests need Docker on your machine. Without it, CI runs them.

CI on a pull request from a fork may wait until the maintainer approves the run. Such a run never has
access to a secret.

## Review, merge and releases

The maintainer is the only reviewer and the only person who merges. Review of outside pull requests is
best effort. An approved pull request goes through an integration branch, where the full gates run once
more. Your commits reach `main` with you as their author.

The maintainer decides when a release is cut. A merged change ships in the next one, and no date is
promised. Never create a `release:` commit or a tag.

## Licence of your contribution

Sovrium is under the [Business Source License 1.1](LICENSE.md), and each version
converts to Apache 2.0 on its Change Date. You keep the copyright of what you write. By contributing,
you license it to ESSENTIAL SERVICES, the company that publishes Sovrium, so that it can ship under
BSL 1.1, under Apache 2.0 after the conversion, and under the commercial licences ESSENTIAL SERVICES
sells.

Sign off every commit with `git commit -s`. The `Signed-off-by` line records that you agree to this
and have the right to contribute the code. Contributing gives no right to the Sovrium name or logo
([TRADEMARK.md](TRADEMARK.md)).

## Use of AI

AI-written code is welcome, with four conditions:

- **One accountable person per pull request.** The person who signs off a code pull request can read
  its diff and answer for it: you read the plan and the diff, you answer the review, and you sign off
  the commits.
- **The tool and the model you used**, named in the pull request.
- **The report `/open-pr` writes**: the plan in short, the agents used, the `gates:lane` output and
  the `TOUCHED DOMAINS:` line. You do not need to write a description by hand.
- **No unattended bots.** A pull request nobody can answer for is closed.

## Security

Never report a vulnerability in an issue, a comment or a pull request. Use
[GitHub's private advisory form](https://github.com/sovrium/sovrium/security/advisories/new); see
[SECURITY.md](SECURITY.md).

## Issues and questions

Open issues from [the forms](https://github.com/sovrium/sovrium/issues/new/choose). For a bug, run `sovrium validate`
on your configuration and search the existing issues first. `sovrium report` prints the address of a new
issue with your version and platform filled in, and sends nothing. Remove secrets and real records from
what you paste.

For a question, start with [the manual](https://sovrium.com/docs), which also ships in the binary as
`sovrium docs`. If it does not answer, open a bug report or a feature request that says what you were
trying to do.

You can leave the Agent brief empty in an issue. Filling it in (acceptance criteria, affected paths,
verification, out of scope) is rung 1. An agent can draft it for you, and you paste it into the form
yourself. An issue becomes `status:ready` only once all four are there, and
only the maintainer marks an issue from an outside account ready. To accept an issue, the maintainer
rewrites its brief in the issue itself. If its text changes afterwards, it must be accepted again.
