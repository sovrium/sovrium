# Guards: what a hook refuses, and the command that checks it

In Claude Code, scripts called hooks stop some mistakes at the moment they are made. Other tools
cannot run them. This page gives, for each one, the command that finds the same mistake. One command
runs almost all of them before you push:

```bash
bun run gates:lane
```

The same checks run in CI on the pull request, whatever tool wrote the change.

## Checked on the files and the commits

| The rule                                                                                        | The hook in Claude Code            | The same answer in any tool                                                                          |
| ----------------------------------------------------------------------------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Every source file carries the copyright header                                                  | `add-license-header.ts` adds it    | `Committed Guard Rules` in `gates:lane` and CI. `bun run license` adds the missing ones              |
| No loop that sleeps and checks (`until … sleep`)                                                | `enforce-no-wait-loop.ts`          | `Committed Guard Rules`, for shell scripts, workflows and `package.json`                             |
| No direct Playwright run, no `SOVRIUM_FULL_REGRESSION`                                          | `enforce-e2e-scope.ts`             | `Committed Guard Rules`, for the same files. `bun test:e2e` refuses a run that is too wide by itself |
| A commit never mixes product and other files; `feat:`, `fix:` and `perf:` are for product files | `enforce-commit-classification.ts` | `Commit analysis` in `gates:lane`, commit by commit                                                  |
| Nothing private in a tracked file                                                               | none                               | `Public Content` in `gates:lane` and CI                                                              |
| A generated file is not edited by hand                                                          | none                               | `Agent Instructions Drift`, `File Structure Doc Drift` and the other drift checks in `gates:lane`    |
| A change to what steers the agents comes alone                                                  | none                               | `PROTECTED PATHS` note in `gates:lane`; the `Protected Paths` check in CI                            |

`Committed Guard Rules` alone: `bun run scripts/drift/check-committed-guard-rules.ts`.

## Only at the moment of the call

These concern a command you type, not a file you commit. No later check can see them, so in another tool
the rule is yours to keep.

| The rule                                                    | The hook in Claude Code                                               | What to do in another tool                                                                                                    |
| ----------------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Work in your own worktree, never write to the main checkout | `enforce-worktree-isolation.ts`, `enforce-bash-worktree-isolation.ts` | Open the worktree as the tool's folder. After the first edits, `git status` there: clean means the writes went somewhere else |
| No push to `sovrium/sovrium`, no tag, no `release:` commit  | `enforce-contributor-role.ts`, in a clone declared by `bun run setup` | Read the URL of `git remote -v` before a push. GitHub refuses the push and the tag to an account without the rights           |
| No waiting loop typed in a terminal                         | `enforce-no-wait-loop.ts`                                             | Use the tool's own `--wait`, or run the command in the foreground                                                             |
| No Playwright run typed by hand                             | `enforce-e2e-scope.ts`                                                | `bun test:e2e -- <spec file> --grep <ID>`                                                                                     |

Three more hooks refuse nothing: `bridge-worktree-rules.ts` names the rules of a file opened in a sibling
worktree, `subagent-context.ts` tells a subagent where it stands, and `notify-attention.ts` sends a
notification. In another tool, the [rules index](rules/README.md) says which rule covers which file.

What each hook reads and what it lets through is in the header of its file, under
[`scripts/hooks/`](../../scripts/hooks/).
