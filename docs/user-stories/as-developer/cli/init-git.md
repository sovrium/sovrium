# `sovrium init --git` Runs Nothing of the New Project

> **Feature Area**: CLI — the first commit of a new project
> **Command**: `sovrium init <dir> --git`, with `--template` or `--from-bundle`
> **Source**: `src/cli/commands/init/git.ts`
> **E2E Specs**: `specs/cli/init-git.spec.ts`
> **Decision**: DEC-2061 (Amendments 4 and 5)
> **Siblings**: [init](./init-command.md) (the first commit and its author, a machine without git: `CLI-INIT-022`, `CLI-INIT-023`)

---

## US-CLI-INIT-GIT: Start a project under git and run nothing in it

**As a** developer starting from a template or a bundle somebody else made,
**I want to** have `sovrium init --git` land the first commit without running a file of the new project,
**so that** I can read the project before anything in it runs.

**Status**: `[x]` Complete

### What `--git` leaves alone

A person's own git settings may tell git to run a program from the project it is in: a hook, or the program that watches the files. Those settings are for the projects they work in. The git commands `init` runs do not follow them, so no file of the new project runs.

The hooks a project holds are ordinary files: they are written with the right to run they had in the template, and are in the first commit. The person's settings apply again to every git command they run afterwards, their next commit included.

### Which `git` it starts

The one of the machine. The folders of `PATH` that are relative, or that lie in the new project by their written or real place, are not looked in (CLI-INIT-GIT-002). When no other `git` is found, the project is made and one line says why there is no repository:

> git was found only in the project folder or through a relative entry of PATH, where no program is started from, so --git was skipped — the project itself was created.
>
> Install git in a folder outside the project, then run 'git init' in the project directory to version it.

With no `git` at all, the words are the ones of `CLI-INIT-023`.

### In a folder that already is a repository

`--git` starts a history; it does not add to one. When the folder already holds a `.git`, whether a folder, a file or a link, no git command runs and the repository is as the person left it, the work they had staged included. The project is written, the exit code is 0, and one line says so (CLI-INIT-GIT-003):

> This folder is already a git repository, so --git made no commit — the project itself was created.
>
> Look at the new files, then commit them yourself with git.

A project made inside a folder of a repository, with no `.git` of its own, gets its own repository.

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                                                                                             | Status |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-INIT-GIT-001        | `init --git` runs no hook the new project holds, whatever the person's own git settings say, and the hook's file is in the project and in its first commit, still a file that can run | ✅     |
| CLI-INIT-GIT-002        | `init --git` never starts a git of the new project, whatever `PATH` says: it uses the one of the machine, or makes no repository and says why when there is no other                  | ✅     |
| CLI-INIT-GIT-003        | `init --git` in a folder that already is a git repository runs no git command, leaves the repository as it is, and says that no commit was made                                       | ✅     |
| CLI-INIT-GIT-REGRESSION | A developer starts a project under git and nothing in it runs                                                                                                                         | ✅     |

### Implementation References

- **E2E Spec**: `specs/cli/init-git.spec.ts`
- **The git commands**: `src/cli/commands/init/git.ts`
- **Where `git` is looked for, and what it is given**: `src/infrastructure/process/started-program.ts`
- **The copy that keeps the right to run**: `src/cli/commands/init/remote-template.ts`
