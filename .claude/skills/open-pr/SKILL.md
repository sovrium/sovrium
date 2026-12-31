---
name: open-pr
description: Use when a contributor's branch is ready to become a pull request - the person types `/open-pr` in the worktree. Runs the lane gates, checks the sign-offs, the issue and the paths, writes the pull request body from the template, shows everything and asks, then pushes the branch to the person's own fork and opens the pull request. Not for starting the work (use contribute), nor for merging branches in the maintainer's clone (use integrate-lanes).
argument-hint: '[<worktree path>]'
disable-model-invocation: true
allowed-tools: Bash(bun run doctor) Bash(bun run gates:lane *) Bash(bun run issues:brief *)
---

# Open the pull request

Everything up to step 5 only reads and prepares. Step 6 makes the work public, so it happens once,
after a yes the person gives to the exact text and target you showed. A yes given earlier, or for
another pull request, does not count.

The worktree is `$ARGUMENTS` when given, otherwise the session's own. Every command below runs there.

Copy this list and tick it as you go:

```text
- [ ] 1. A contributor's clone, a clean branch, a fork
- [ ] 2. Gates green, or every red explained
- [ ] 3. The change is one ready issue, one rung, signed off
- [ ] 4. The body is filled from the template
- [ ] 5. The person said yes to this text and this target
- [ ] 6. Pushed to the fork, pull request opened
```

## 1. Where you are

- `bun run doctor`: a `Role` of **`maintainer` stops here**. In that clone a branch is left for a
  local merge and never pushed.
- `git status --short` is empty and the branch is not `main`. Uncommitted work: ask the person what
  belongs in the pull request. Never commit it to make the list pass.
- **The fork** is the remote of `git remote -v` that is not `sovrium/sovrium`, judged by its URL and
  never by its name. None: the person runs `gh repo fork --remote`. Several: ask which.

## 2. The gates

`bun run gates:lane`. Keep its last lines, `TOUCHED DOMAINS:` included.

- **Red**: stop. Read the contract the gate prints, fix the cause through the owning agent, run it
  again. Never raise a baseline, widen a list or edit the gate.
- **`UNKNOWN`**: not green. Run that gate again alone. Still unknown for lack of memory: the body
  says so, and CI runs it.
- **`load`** beside a unit test: it passed when run alone. Say so.

## 3. What the change is

| Check | How | If it fails |
| --- | --- | --- |
| The issue is still accepted | `bun run issues:brief <number>` exits 0 | Stop, and give the reason it prints. CI would refuse the pull request |
| Every commit is signed off by its author | `git log main..HEAD --format='%h %ae [%(trailers:key=Signed-off-by,valueonly,separator=%x2C)] %s'` | Below |
| Protected paths come alone | `gates:lane` prints no `PROTECTED PATHS` note | Split the branch: the harness change is a pull request of its own |
| One rung | The files are a story with its spec, or the code with its manual page, or the harness | Split the branch: the maintainer accepts the spec before reading the code written for it |
| Commit types | `classifying-a-commit`; no `release:` commit | Reword before the push |

**A missing sign-off is the person's to give.** It records that they agree to the
[contribution terms](https://github.com/sovrium/sovrium/blob/main/CONTRIBUTING.md#licence-of-your-contribution)
and have the right to contribute the code. Name the commits, say that, and ask. Only after their yes,
`git rebase --signoff main` signs every commit of the branch. Then run the check again.

**Reviews.** Rungs 3 and 4 need `/code-review`, and `/security-review` when `src/` changed. If they
were not run on this diff, run them now or let the person decide to go without. The body states what
was run and what it found, never a review that did not happen.

## 4. The body

Fill `.github/pull_request_template.md` into `tmp/open-pr/body.md` (ignored by git). Keep its headings
and its order, and keep the line `Issue: #<number>` alone on its line: a required check reads it.

- **Rung**: one, the others deleted.
- **Plan**: from the approved plan, two to five lines, in your own words. Do not paste the issue.
- **Agents, tool and model**: the ones used. Ask the person if you do not know.
- **Gates**: the summary lines, each red or `UNKNOWN` with its reason.
- **Licence**: ticked only when every commit is signed off.
- `Closes #<number>` belongs in the commit that ends the issue (rung 3), never in the body.

Everything here is public. Remove home paths, machine names, tokens, customer names and real records
from the gate output before it goes in.

The title is a Conventional Commit line a stranger can read. With one commit, it is that commit's.

## 5. The question

Show the person, in full: the fork's URL and the branch name, the target `sovrium/sovrium` `main`,
the commits, the title and the body. Then ask: push and open, change something, or stop. Wait for the
answer. After any change, show it again.

## 6. Push and open

Write the names out: a guard refuses a push whose target it cannot read.

```bash
git push <fork remote> HEAD:refs/heads/<branch>
gh pr create --repo sovrium/sovrium --base main --head <fork owner>:<branch> \
  --title "<title>" --body-file tmp/open-pr/body.md
```

- Never to `sovrium/sovrium`, never a tag, never `--force`. If a guard refuses, stop: it is right.
- If the push works and `gh pr create` fails, nothing is lost. Read the error and run only that
  command again.
- **The pull request exists already** (`gh pr list --repo sovrium/sovrium --head <branch> --json number,url`):
  after the same question, push, then `gh pr edit <number> --repo sovrium/sovrium --body-file tmp/open-pr/body.md`.
  A branch that was rebased needs `--force-with-lease`, which the person agrees to by name.

## Report

The pull request's address, the branch and the fork. Then what happens next: the maintainer reads
the change, approves the CI run if GitHub asks for it, then reviews it. Do not announce a delay. To answer a review: work in
the same worktree, commit, and type `/open-pr` again. The worktree is removed after the pull request
is merged or closed.
