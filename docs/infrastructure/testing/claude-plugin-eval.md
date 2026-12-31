# claude plugin eval - Evaluation Suites for the Shipped Agent Skills

## Overview

**Tool**: `claude plugin eval`, a subcommand of the Claude Code CLI (the format below was read off version 2.1.322 on 2026-11-10)
**Purpose**: Runs the trigger and outcome cases under `src/skills/<skill>/evals/` against the skill, with and without it loaded, and scores each run with the case's graders.
**Scope**: maintainers only. `evals/` is never embedded in the binary, never written by `sovrium skills` and never read by a public-prose gate (ADR-035 A2.8). Every run is a paid model run on the operator's own credential.

## Suite layout

| Path                                    | What it is                                                                                                                                           |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `evals/<case>/prompt.md`                | The prompt as the user types it, after a frontmatter block (`max_turns`, `allowed_tools`, `timeout_seconds`, `tags`). An unknown key fails the case. |
| `evals/<case>/graders/*.md`             | One grader per file: frontmatter `type` (`llm`, `regex`, `tool_used`, `tool_order`, `file_exists`, `baseline`) and `weight`.                         |
| `evals/<case>/case.yaml`                | Optional beside `prompt.md`. Sovrium uses it for `context.scaffold_script` only, with `schema_version: '1.1'` and `name` equal to the folder.        |
| `evals/<case>/scaffold.sh`              | The case's scaffold (below).                                                                                                                         |
| `evals/<case>/mocks/<server>/<tool>.md` | Case-level mocks. They layer over the suite's: a tool mocked here replaces the suite's mock of the same tool for this case only.                     |
| `evals/mocks/<server>/<tool>.md`        | Suite-wide MCP mocks, one file per tool, named by the raw tool name.                                                                                 |
| `evals/mocks/<server>/_tools.json`      | The server's saved `tools/list` answer, so the model sees the real descriptions and input schemas.                                                   |
| `evals/fixtures/<app>/`                 | The app config a scaffold copies, or a mock was generated from. Not a case: it holds no `prompt.md`.                                                 |
| `evals/results/`                        | Run output. Gitignored.                                                                                                                              |

The layout is held by the `src/skills/*/evals/**/*` row of `eslint/layout-policy.ts`.

## The app a case talks about: scaffold, not a home path

The run's sandbox is a fresh temporary directory: `HOME` is `<sandbox>/home` and the working directory is `<sandbox>/home/cwd`. A prompt that says "my app in `~/apps/bookshop`" therefore names a directory that does not exist, and the model reports exactly that instead of doing the task.

A case that needs an app on disk carries a scaffold:

```yaml
# evals/<case>/case.yaml
schema_version: '1.1'
name: <case>
context:
  scaffold_script: scaffold.sh
```

```bash
# evals/<case>/scaffold.sh
set -eu
cp -R "$(dirname "$0")/../fixtures/bookshop/." .
```

The runner executes the script with `bash`, its cwd set to the run's working directory and `HOME` set to the sandbox home, before the agent starts. It only does so when the run passes `--scaffold`; without the flag the case runs against an empty directory and the runner prints a warning naming the case.

The app goes in the working directory, not under `~/apps/<name>`, for two reasons read off the runner:

- the agent may WRITE only under its working directory and the sandbox temp directory (it may read anywhere under `HOME`), so an app under `~/apps/` can be read but not edited;
- `file_exists` graders and the run's file evidence look at the working directory.

A prompt for a scaffolded case therefore places the app where it is: "my Sovrium app (app.yaml in this folder)". Each fixture app is checked with `sovrium validate` when it is written.

## Mocks of the Sovrium config MCP

The mocks answer the way the stdio config MCP does (`src/application/use-cases/config/config-mcp-tools.ts`, `src/cli/commands/mcp-config-write.ts`):

| Tool                      | Answer                                                                     |
| ------------------------- | -------------------------------------------------------------------------- |
| `<app>_config_list_files` | `{ files: [{ path, sha256, bytes }] }`, paths relative to the project      |
| `<app>_config_read_file`  | `{ path, content, sha256 }`                                                |
| `<app>_config_write_file` | `{ path, sha256, snapshot, reloadHint }`; a stale `expectedSha` is refused |
| `<app>_config_validate`   | `{ valid, findings, notices }`                                             |

Rules the mocks follow:

- **Digests are real.** `sha256` is the SHA-256 of the exact `content` string, so the `expectedSha` the model sends back can be checked. The digest a mocked write reports is a fixed value, and the write mock accepts it too, so a second write in a row works.
- **A write guards what the skill must get right**: `expect: { path: [...], expectedSha: [...], content: string }`. A wrong file or a wrong digest aborts the run, which is the regression signal the format intends.
- **A read of a one-file app carries no guard.** `expect:` cannot express "missing means `app.yaml`": a list, a literal and a regex all fail on an absent argument, and an absent value is not one of the type names. With no guard, a call with or without `path` is answered as `app.yaml`, which is what the real server would serve for the one file there is.
- **A split config uses an agent responder for `read_file`** (`type: agent`, the body holding each file's exact answer). A fixed responder cannot key its answer on a path with a `/` in it: the `{{file:…{input.path}…}}` template accepts a plain file-name segment only. A run does NOT write into the case: it records each new agent answer under `<output-dir>/mock-recordings/<server>/` and lists it, with its sha256, in `ADOPT.txt` there. To pin an answer, check the recording against the content and digest the mock holds, copy it into `<case>/mocks/.replay/<server>/`, check its sha256 against the printed one, and commit it; later runs replay it with no model call. Delete it to re-record.
- **`_tools.json` comes from the real definitions, never by hand**: `bun run build:skill-eval-tools` renders it as `sovrium mcp --project` serves each mocked tool (`asServedConfigTools(compileConfigTools(app, { writeEnabled: true }))`, every mock of the suite and its cases), creating it for a suite that has none, and `Skill Eval Tools Drift` fails a list that drifts or is missing. Without it the model sees a nameless schema (`{ type: object, additionalProperties: true }`), no description and no `required`, and sends calls the real server would refuse.

## Running a suite

From a scratch directory, never the worktree root:

```bash
claude plugin eval <worktree>/src/skills/sovrium-pages \
  --model sonnet --trust-plugin --no-publish --runs 2 \
  --scaffold --allow-tools Bash --output-dir <scratch>/r
```

- `--scaffold` is required for any suite that has a scaffolded case.
- `--max-cost-usd 0` loads every case and its mocks, plans the runs, and starts none (the ceiling is checked as `spent >= ceiling` before each run). Use it to check a suite's files without paying for a run.
- `--case <name>` narrows to one case; with `--max-cost-usd 0` it prints that case's mock table, including which layer answers each tool.

## Troubleshooting

| Symptom                                         | Cause                                                                                                  |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| "`~/apps/<name>` doesn't exist in this sandbox" | The case has no scaffold, or the run omitted `--scaffold`, or the prompt still names a home path       |
| "input violates expect: path = (missing)…"      | A read mock guards an argument the model left out; drop the guard (one-file app) or ship `_tools.json` |
| "There is no `<app>_config_write_file`"         | The tool has no mock, so the runner does not list it                                                   |
| `scaffold failed (exit N)`                      | The script's `stderr` follows; it runs with a minimal `PATH` and `HOME`                                |
