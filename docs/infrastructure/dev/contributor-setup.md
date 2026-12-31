# Contributor setup: `bun run setup`, `bun run doctor` and the role

What makes a fresh clone ready to work in, from any path, with any remote names, on macOS or Linux.

| Command          | What it does                                                                                                |
| ---------------- | ----------------------------------------------------------------------------------------------------------- |
| `bun run setup`  | Installs, writes the local files below, ends with `doctor`. Safe to run again: only adds what is missing    |
| `bun run doctor` | Read-only. Prints one line per check and a fix per problem; exit 1 on a failure, 0 with warnings            |
| `.devcontainer/` | The same setup in a container or a codespace: Bun at the pin, the browser's libraries, then `bun run setup` |

Sources: `scripts/dev/setup.ts`, `scripts/dev/doctor.ts`, and the checks they share in
`scripts/lib/checkout-checks.ts`. They run before `node_modules` exists, so they import nothing
outside `node:` and dependency-free siblings.

## What `setup` writes

| File                          | Content                                                                                   | Where                              |
| ----------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------------- |
| `sovrium-role.json`           | The role, below                                                                           | git common dir, so never committed |
| `.env.local`                  | Three E2E helper ports no other worktree of this clone uses; keys already set are kept    | the checkout, gitignored           |
| `.claude/settings.local.json` | Contributor only: agents run on the session's model, the two maintainer agents are denied | the main checkout, gitignored      |

## Reading a framework's source: `bun run vendor:fetch`

Optional: no command, test or gate reads `vendor/`, and a clone works without it. Run it when a question
is about what Bun, Effect, Hono, Drizzle or Better Auth actually does, and their documentation does not
answer. It brings their sources at the versions installed, from their public repositories, to read:
nothing in them is run or installed.

| Command                                 | What it does                                                             |
| --------------------------------------- | ------------------------------------------------------------------------ |
| `bun run vendor:fetch --only hono`      | One of `effect`, `better-auth`, `drizzle-orm`, `hono`, `bun`; repeatable |
| `bun run vendor:fetch`                  | All five: about a minute and 940 MB, of which Bun is 750                 |
| `bun run vendor:fetch --only x --force` | Replaces a folder this command did not fetch                             |

It does nothing for a copy already at the right version. After a dependency bump, `doctor` names the
copies left behind.

## The role

`contributor` or `maintainer`, declared once per clone and shared by its worktrees. The maintainer
runs `bun run setup --role maintainer` in a terminal; an agent may not.

| Under `contributor`                                                | Held by                                     |
| ------------------------------------------------------------------ | ------------------------------------------- |
| No push to the upstream repository, no tag push, no release commit | `scripts/hooks/enforce-contributor-role.ts` |
| A branch pushed to a fork is allowed                               | the same hook                               |
| No machine lock: heavy gates never wait for another worktree       | `scripts/lib/quality-lock.ts`               |

- **Upstream is a URL, not a remote's name**: any remote whose push URL ends in the `owner/name` of
  `package.json`'s `repository`, on any host, after git's own `insteadOf` rewriting.
- **An absent or malformed file reads as `contributor`** for the push rules. The machine lock is the
  exception: it is skipped only when `contributor` was declared, so an undeclared clone still
  serialises its heavy gates.
- The hook is a guard on what an agent types. Repository permissions are the real boundary.

## The model agents run on

An agent file's `model:` outranks `CLAUDE_CODE_SUBAGENT_MODEL`. `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1`
outranks both, and alone it puts every agent on the session's model
([Claude Code documentation](https://code.claude.com/docs/en/sub-agents)), from Claude Code 2.1.257.
`setup` writes it only when neither variable is set; edit `.claude/settings.local.json` to choose.

## Troubleshooting

| `doctor` says                         | Meaning                                                                                              |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Bun: another version is running       | Run the printed install line; a newer patch of the same minor only warns                             |
| Clone: shallow history                | `gates:lane` measures a branch from where it left `main`; `git fetch --unshallow`                    |
| Clone: no fork among the remotes      | A contributor has nowhere to push yet                                                                |
| E2E browser: does not start           | Linux without Chromium's libraries; the fix needs `sudo`, which `setup` never asks for               |
| `vendor/`: not the versions installed | A dependency moved since the last fetch; run the printed command, or delete the folder               |
| Memory: below 16 GB                   | `gates:lane` is a contributor's gate and CI runs the heavy ones                                      |
| Docker: not installed                 | Fine. Every local E2E run needs it (Postgres, mailbox, object storage); without it CI runs the specs |
