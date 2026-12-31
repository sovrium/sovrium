# Harness Context

> Where an instruction to Claude Code lives in this repository, how much context each place may
> cost, and how that is kept true. The single authority for the approach: a lane brief, a rule,
> a skill or a hook that disagrees with this file is wrong, and is fixed here first or there.

**Owner.** `repo-toolchain-architect` (founder ruling, 2026-12-04), for the approach, the budgets,
the Instruction Budget gate, the shape of `.claude/skills/`, the loading of `.claude/rules/`, the
hooks and `.claude/settings.json`. §6 says what stays with other owners.

Measured on Claude Code **2.1.336**. The facts in §1 were taken from the official documentation
(`https://code.claude.com/docs/llms.txt`) or observed locally; each says which.

## 1. Harness facts this document relies on

Every placement rule below follows from one of these. When a Claude Code upgrade changes one,
this section changes first and the rules that cite it are re-read.

| #   | Fact                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Source                                                                                                                                                                                                                                                                                                                                                             |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| F1  | The root `CLAUDE.md` with the `AGENTS.md` it imports (F5), every `.claude/rules/*.md` **without** `paths:`, the user `~/.claude/CLAUDE.md` and the first 200 lines or 25 KB of the auto-memory `MEMORY.md` load at session start, in the main session and in every subagent.                                                                                                                                                                         | Docs (memory).                                                                                                                                                                                                                                                                                                                                                     |
| F2  | A rule **with** `paths:` loads when Read, Write or Edit (or a single-file `cat`/`head`) touches a matching file. Its patterns are relative to the directory holding the rule's `.claude` folder, i.e. the primary checkout.                                                                                                                                                                                                                          | Docs (memory, "Path-specific rules").                                                                                                                                                                                                                                                                                                                              |
| F3  | **A path-scoped rule does not fire for a file in a sibling worktree** (`../sovrium-<slug>/…`). The docs: "To have path-scoped rules load for files in a sibling git worktree, start Claude Code in that worktree or move the session there with `/cd`." A subagent takes its instruction files from the main conversation, never from its worktree.                                                                                                  | Docs (memory; worktrees, "Isolate subagents with worktrees"). **Observed 2026-12-04**: reading `.github/labels.yml` inside `../sovrium-harness-context` loaded nothing; reading the same file in the primary checkout loaded `quality-gates.md` and `issues.md`.                                                                                                   |
| F4  | A path-scoped rule (and a nested `CLAUDE.md`) over the per-file limit is delivered **truncated**: 40,000 characters on a 200K context window, 150,000 on a 1M window (later models). Past the cut Claude sees a note to Read the rest. An always-loaded file is not truncated; it is simply paid for every turn. Over 4 MiB a file is skipped.                                                                                                       | Docs (memory, "Claude ignores the end of my subdirectory CLAUDE.md"). Observed: `quality-gates.md` arrived cut at line 161.                                                                                                                                                                                                                                        |
| F5  | `@path` outside backticks in a `CLAUDE.md` or rule IMPORTS the file (recursive, four hops). Inside a code span or fence it is inert. Imports organise, they never reduce cost. `@AGENTS.md` in the root `CLAUDE.md` is the documented way to share one file with other tools: it loads once, at start, in the main session and in every subagent that loads `CLAUDE.md`, with no approval since it is inside the repository.                         | Docs (memory, "Import additional files").                                                                                                                                                                                                                                                                                                                          |
| F6  | A rule's frontmatter reads only `paths:`. Unparseable frontmatter makes the rule load as if it had no `paths:`, i.e. **always**.                                                                                                                                                                                                                                                                                                                     | Docs (memory, "Rule frontmatter").                                                                                                                                                                                                                                                                                                                                 |
| F7  | Subagent descriptions are in context on every turn of the session that can delegate; above 15,000 tokens combined Claude Code warns at startup. An agent's body loads only when that agent runs. With a `memory:` key, the first 200 lines or 25 KB of its `MEMORY.md` load too; no agent here has that key (§2).                                                                                                                                    | Docs (sub-agents).                                                                                                                                                                                                                                                                                                                                                 |
| F8  | Skill descriptions are listed every turn; `description` + `when_to_use` is truncated at **1,536 characters** in that listing. The body loads only when the skill is invoked or preloaded. `SKILL.md` should stay under 500 lines, detail in supporting files.                                                                                                                                                                                        | Docs (skills).                                                                                                                                                                                                                                                                                                                                                     |
| F9  | A skill listed in an agent's `skills:` frontmatter is injected **whole** into that agent at startup (first 32 names). It cannot preload a skill marked `disable-model-invocation: true`.                                                                                                                                                                                                                                                             | Docs (sub-agents, "Preload skills").                                                                                                                                                                                                                                                                                                                               |
| F10 | `` !`cmd` `` in a `SKILL.md` runs before Claude sees the skill. **Any failure aborts the whole invocation**: Claude never sees the skill, only `Shell command failed for pattern "…"`. Exit 1 of a search or comparison command is tolerated; anything else needs `\|\| true`. The command runs in the **session's** working directory, which for a lane is the primary checkout, not its worktree.                                                  | Docs (skills, "Inject dynamic context"); the cwd consequence follows from F3's model and is not separately documented.                                                                                                                                                                                                                                             |
| F11 | A skill's own `paths:` do not match in a sibling worktree either.                                                                                                                                                                                                                                                                                                                                                                                    | Docs (skills, "Skill paths don't match").                                                                                                                                                                                                                                                                                                                          |
| F12 | Hook input carries `agent_id` and `agent_type` when the hook fires inside a subagent (and `agent_type` when the session runs with `--agent`). A settings-level `PreToolUse` hook can therefore tell `release-manager` from every other agent; the main session carries no `agent_type`. Frontmatter `hooks:` in an agent file run only while that agent runs, need the workspace trust dialog, and do not cover the main session or built-in agents. | Docs (hooks, "Common input fields"; sub-agents, "Define hooks for subagents"). **Observed 2026-12-04** (2.1.336, headless `claude -p` with a logging `PostToolUse` hook): the main conversation's input has neither field; an `Explore` subagent's input carries `"agent_id":"a3f44b6f1b1682889","agent_type":"Explore"` with the SAME `session_id` as its parent. |
| F13 | `Task` is a legacy alias of `Agent` in tool lists, permission rules and matchers.                                                                                                                                                                                                                                                                                                                                                                    | Docs (sub-agents: "In version 2.1.63, the Task tool was renamed to Agent. Existing `Task(...)` references … still work as aliases"). **Observed**: the 2.1.336 binary carries the legacy-name map `{Task:"Agent", KillShell:"TaskStop", KillBash:"TaskStop", …}` applied to every tool name it reads, so a bare `Task` in `tools:` resolves to `Agent`.            |
| F14 | `TodoWrite` and the `Task*` tracking tools are provided by default only on Opus 4.7, Sonnet 4.6, Haiku 4.5 and earlier. On the models this repository runs, naming them in `tools:` grants nothing.                                                                                                                                                                                                                                                  | Docs (tools reference, "Task tool availability").                                                                                                                                                                                                                                                                                                                  |
| F15 | A `PostToolUse` hook that prints `{"hookSpecificOutput":{"hookEventName":"PostToolUse","additionalContext":"…"}}` on exit 0 has that text delivered to the model as a system reminder beside the tool result, in the main conversation and in a subagent alike; it never blocks. The string is capped at 10,000 characters (past it the model sees a file path and a 2,000-character preview).                                                       | Docs (hooks, "Add context for Claude", output cap). **Observed 2026-12-04**: the rule bridge (§10) run under a headless session; the main conversation quoted the reminder verbatim, and the subagent's read produced its own.                                                                                                                                     |
| F16 | A subagent briefed with a worktree path but spawned without `isolation: "worktree"` runs with the **session's** cwd, the primary checkout, and its `Bash` cwd returns there between calls. A hook's cwd therefore says where the session started, not where the agent works; `agent_id` (F12) is the only per-agent key a hook has.                                                                                                                  | Observed 2026-12-04 in every lane of this programme (each `Bash` call starts in the primary checkout). The worktree anchor (§11) is built on it.                                                                                                                                                                                                                   |
| F17 | Codex reads at most 32,768 bytes of project instructions by default (`project_doc_max_bytes`), every `AGENTS.md` on the way counted together. Copilot reads `.github/copilot-instructions.md`, Gemini CLI reads `GEMINI.md` and follows its `@file.md` imports, Cursor reads a root `AGENTS.md` and `.cursor/rules/*.mdc`, Aider reads what `--read` names. None runs a Claude Code hook, loads `.claude/rules/` or lists `.claude/skills/`.         | The tools' own docs, read 2026-12-23: learn.chatgpt.com/docs/agent-configuration/agents-md, docs.github.com (add repository instructions), geminicli.com/docs/cli/gemini-md, cursor.com/docs/rules, aider.chat/docs/usage/conventions, agents.md. Not observed in a live session.                                                                                  |

## 2. The placement decision tree

Apply it to **one instruction at a time**, not to a file. A file is a set of instructions that
happened to be written together; each may belong somewhere different.

```
1. Can a machine decide it, and is a wrong allow worse than a wrong deny?
   ├─ yes, and it is an EVENT (a tool call, a commit, a session or subagent start)
   │     → HOOK (scripts/hooks/, wired in .claude/settings.json). Fail open on ambiguity.
   ├─ yes, and it is a property of the TREE (a file, a count, a shape)
   │     → GATE (a drift check, an ESLint rule) — not this document's subject.
   └─ no → 2.
2. Must it bind on EVERY turn, for every agent, whatever file is open?
   └─ yes → ALWAYS-LOADED LINE. True in any tool, and for a contributor: root AGENTS.md.
            Claude Code's own, or the maintainer's: root CLAUDE.md. Or a rule with no `paths:`.
            One sentence of the rule, a pointer to the detail. → done.
3. Must it bind on a turn that touches a particular PATH?
   ├─ and must it also bind a LANE working in a sibling worktree?  (F3: paths: cannot)
   │     → the binding sentence in the owning AGENT PROMPT (or always-loaded),
   │       plus the path-scoped rule for main-session readers. Never the rule alone.
   └─ only the main session / a session started in that checkout
         → PATH-SCOPED RULE, under its own cap (§3).
4. Is it a PROCEDURE someone follows on demand (steps, a recipe, a checklist)?
   ├─ the steps are mechanical and could run without judgement → PLAIN SCRIPT
   │     (scripts/dev/ or scripts/drift/), and NO skill that only says "run it".
   └─ the steps need judgement, context or several tools → SKILL (.claude/skills/).
5. Is it background a reader consults (rationale, history, a gate's full contract)?
   → an ON-DEMAND DOCUMENT under docs/, reached by a pointer from 2, 3 or 4.
```

**The hard rules.**

- **An instruction that must always bind never lives only in a skill.** A skill is a procedure
  loaded when someone thinks to load it; a rule that must hold when nobody thought of it is an
  always-loaded line or a hook. When a procedure moves into a skill, its binding sentence stays
  where it was, followed by "invoke `<skill>` before …".
- **An instruction that must bind a lane never lives only in a path-scoped rule** (F3). Until the
  worktree rule bridge (§10) is on `main`, the binding sentence also lives in the owning agent
  prompt or in the lane brief, which tells the lane to Read the rule by path. After it lands, the
  bridge reminds a lane of the rule on first touch; a binding sentence the lane must obey BEFORE
  touching a file still goes in the prompt or the brief.
- **A path-scoped rule must be readable whole** (F4): over its cap, the end is silently gone.
- **One home per instruction.** A second copy is a pointer, never a restatement; a restated
  number is the first thing to rot. The copies other tools read are the one exception, and nobody
  writes them: they are generated (§12).
- **No agent keeps notes between runs** (2026-12-22). A lesson that must outlive a run is an
  instruction like any other: the tree places it, and the owner of that skill, rule, document or gate
  writes it there, in the same change when it can. A fact about one run goes in its report.
- **A skill that only says "run this command" is not created.** The command goes in the binding
  line or the script's `--help`.

**The tests, each a yes/no.**

| Test                                                                 | Yes means                                          |
| -------------------------------------------------------------------- | -------------------------------------------------- |
| Deterministic? A script could decide every case from its input       | hook or gate, not prose                            |
| Every turn? Ignoring it on an unrelated turn would cause harm        | always-loaded                                      |
| Path trigger? It concerns only work on certain files                 | path-scoped rule (+ agent prompt if lanes need it) |
| Event trigger? It concerns a moment (a commit, a spawn, a tool call) | hook                                               |
| On demand? Someone looks it up when doing a named task               | skill (judgement) or script (mechanical)           |
| Reference? It explains why, or lists history                         | on-demand document                                 |

## 3. Budgets

Characters are measured with `wc -m` (code points), bytes with `wc -c` where the harness limit is
in bytes. **The authority is `scripts/baselines/instruction-budget.json`**, read by
the `Instruction Budget` gate (`scripts/drift/check-instruction-budget.ts`, contract in
`docs/architecture/quality-gates.md`); the keys below are that file's keys. This table records the
decision and the history; the JSON holds the live ceilings, targets, hard caps and the dated
exceptions (a borrowed number rots, an owned one does not). Read today's figures off the gate:
`bun run scripts/drift/check-instruction-budget.ts` prints every reading with its ceiling, its hard
cap and its distance to target.

How the gate reads the table:

- A **ceiling** is shrink-only and per file as well as per key: `alwaysLoaded.file`, `pathRule.file`,
  `agent.description.file` and `agent.prompt.file` hold one row per file, so a file may not grow
  even while its key's total shrinks. `--update-baseline` lowers them and refuses to raise.
- **Skills carry hard caps only**, no ceiling per file.
- A **hard cap already broken** when the gate landed is a dated `exceptions` entry saying
  what clears it. Each is printed on every run
  and reads as removable once its file is back under the cap.
- The vendored `impeccable` skill is in the baseline's `exempt` map: measured, never judged.
- An agent description is measured as its YAML-decoded value, so the gate's figures differ from a
  `wc -m` of the raw frontmatter; the first column of figures below is the hand
  measurement the budgets started from.

| Key                                                    | What is measured                                                       |                                                     Start (2026-12-04) |                         Target | Kind     |
| ------------------------------------------------------ | ---------------------------------------------------------------------- | ---------------------------------------------------------------------: | -----------------------------: | -------- |
| `alwaysLoaded.total`                                   | `CLAUDE.md` + every rule without `paths:`                              |                                                                 61,165 |                         30,000 | ceiling  |
| `alwaysLoaded.file["CLAUDE.md"]`                       | root `CLAUDE.md`                                                       |                                                                 42,560 |                         22,000 | ceiling  |
| `alwaysLoaded.file[".claude/rules/parallel-gates.md"]` | unscoped rule                                                          |                                                                 11,949 |                          3,500 | ceiling  |
| `alwaysLoaded.file[".claude/rules/e2e-scope.md"]`      | unscoped rule                                                          |                                                                  6,656 |                          3,000 | ceiling  |
| `pathRule.maxChars`                                    | any one rule with `paths:`                                             |                                           265,676 (`quality-gates.md`) | **40,000 hard**, 12,000 target | hard cap |
| `pathTrigger.maxChars`                                 | sum of the rules one file can trigger, at full size                    | 333,624 (`scripts/dev/file-issue.ts`: layout + quality-gates + issues) |                         25,000 | ceiling  |
| `agent.description.maxChars`                           | one agent's `description:`                                             |                                       10,962 (`product-surface-pilot`) |                          1,600 | ceiling  |
| `agent.description.total`                              | all eight                                                              |                                                                 44,618 |                         13,000 | ceiling  |
| `agent.prompt.total`                                   | all eight `.claude/agents/*.md`, whole files                           |                                                                883,892 |                        480,000 | ceiling  |
| `skill.listing.maxChars`                               | `description` + `when_to_use` of one skill                             |                                                                    500 |                 **1,024 hard** | hard cap |
| `skill.body.maxLines`                                  | one `SKILL.md`                                                         |                                      776 (`regression-test-generator`) |                   **500 hard** | hard cap |
| `atImport.count`                                       | bare `@path` outside backticks in `CLAUDE.md` and `.claude/rules/*.md` |                                              to be counted by the gate |                     **0 hard** | hard cap |

Notes on the numbers.

- **Hard caps come from the harness** (F4, F7, F8, F5) or from the portable Agent Skills spec
  (1,024-character description, the bound `Skills Reference Drift` already holds for the skills
  Sovrium ships). They are never raised.
- **Ceilings only shrink.** The change that shrinks a file lowers its ceiling in the same commit. A
  ceiling only ever moves down, except under §7's raise procedure.
- **`pathTrigger` is what a main-session reader pays**, not a lane (F3).

Added on 2026-12-23 with the root `AGENTS.md`: `agentsMd.maxBytes`, the root `AGENTS.md` in bytes, hard
cap 32,768 (F17). `alwaysLoaded.file` holds a row for `AGENTS.md` and `alwaysLoaded.total` counts it,
because `CLAUDE.md` imports it; `atImport.count` allows that one import and requires it.

## 4. Skill conventions (`.claude/skills/`)

These are this repository's internal skills. The Agent Skills Sovrium **ships** to users live in
`src/skills/` and follow ADR-035 A2 and `Skills Reference Drift`, not this section.

**Naming.** Directory = `name:` = kebab-case, at most 64 characters, a gerund phrase that names
the task (`writing-e2e-specs`, `recovering-a-release`), never an agent name. One skill, one task.
Ten names do not follow it, and this is the one list of them. Two are commands a contributor
types, named as the contributor pages print them: `contribute` and `open-pr`. Eight predate the
convention and stay: `app-preview`,
`docs` (it keeps the `/docs` command people type), `framework-docs`, `impeccable` (vendored, the
name is upstream's), `integrate-lanes`, `regression-test-generator`, `shadcn-design` and
`worktree`. A rename breaks the slash command and every agent file that cites the name, for no
gain in what the listing tells a model. An eleventh name joins the list only by an edit here.

**Frontmatter, and when to use each field.**

| Field                            | Use it when                                                                                                                                                                                                                                                                                                      | Default here                                                                                      |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `name`, `description`            | always                                                                                                                                                                                                                                                                                                           | required                                                                                          |
| `when_to_use`                    | the trigger phrases do not fit the description; counts toward the 1,024                                                                                                                                                                                                                                          | rarely                                                                                            |
| `argument-hint`                  | the skill takes arguments (`[lane-branch…]`)                                                                                                                                                                                                                                                                     | when it takes any                                                                                 |
| `disable-model-invocation: true` | the skill has side effects a model must never start on its own **and** no agent is meant to run it (regenerating snapshots, a dependency update). A procedure an agent must run itself stays model-invocable and marks who may take each writing step instead (`recovering-a-release`, run by `release-manager`) | false. Note F9: such a skill cannot be preloaded, nor invoked by any agent through the Skill tool |
| `user-invocable: false`          | background knowledge that is no use as `/name`                                                                                                                                                                                                                                                                   | true                                                                                              |
| `allowed-tools`                  | the skill's steps need a tool call pre-approved for that turn; list the exact commands (`Bash(bun run gates:lane*)`), never a broad `Bash`                                                                                                                                                                       | absent                                                                                            |
| `context: fork` + `agent:`       | the work is a self-contained read or report whose intermediate output should not enter the caller's context (a log read, a census)                                                                                                                                                                               | absent                                                                                            |
| `paths:`                         | **never** (F11: it does not match in lane worktrees, so it would trigger for the router only)                                                                                                                                                                                                                    | absent                                                                                            |
| `model`, `effort`                | only on the founder's request                                                                                                                                                                                                                                                                                    | absent                                                                                            |

**Description that triggers.** Open with "Use when …" and the task in the words a person types,
then what it produces. State one boundary ("not for …") when a sibling skill or agent is close.
No history, no ids, no agent names unless the skill is an agent's tool. Keep it under 600
characters by habit; 1,024 is the cap.

**Dynamic context (`` !`cmd` ``).** Allowed only for a read whose failure should stop the skill.
Every injected command either cannot fail or ends in `|| true` (F10), and never assumes the cwd
is the lane's worktree: pass the path as an argument, or read it from `$ARGUMENTS`.

**Progressive disclosure.** `SKILL.md` carries the procedure and the decision points, under 500
lines. Detail goes in `references/*.md` one level deep, linked from `SKILL.md` with what each file
is for; scripts the skill runs live under `scripts/` of the repository (tested, licensed), not
inside the skill directory, unless they are the skill's own fixtures.

Name a supporting file by what it holds for the skill, never like a report (`report-template.md`,
`analysis-template.md`, `*-summary.md`): a subagent works under a harness instruction not to Write
report, summary, findings or analysis `.md` files, and declines such a name even for a template.
Use `output-template.md`, `report-shapes.md`. A reference file links only to its siblings, never
to a file that exists solely through another reference. It states each lesson itself, with the
reason and what to do: it never sends the reader to an agent's notes, which a reader of the
repository does not have.

**Preload or load on demand.**

- **Preload with `skills:`** in an agent only when that agent uses the skill on most runs; the
  whole body is then part of the agent's startup, so a preload **saves nothing** for that agent,
  it only removes a Skill call. It buys reliability, not context.
- **Load on demand** otherwise: the description is the cost, the body is paid once per use. An
  agent that needs to invoke skills must list `Skill` in `tools:`.
- A preloaded skill is never also restated in the agent body.
- A skill an agent preloads reads its target from the agent's brief as well as from `$ARGUMENTS`:
  a preloaded body is injected without arguments (inferred from F9, not observed).

**Absolute paths in a skill.** A skill that must print an absolute path (a brief's worktree line)
derives it from injected context rather than hard-coding one clone's path: the first line of
`git worktree list` is the primary checkout from any cwd in the repository, so it survives F10's
cwd caveat and a different clone. A placeholder the skill fills (`<primary>`) is resolved in the
output, never left for the reader.

**Binding line, then skill.** When a rule's procedure moves into a skill, the rule keeps one line per instruction that must bind and adds
"invoke `<skill>` before …"; the skill restates those lines as checks at the step where they apply,
and its `references/traps.md` carries the symptom-to-fix table, which binds nothing.

**The listing.** `.claude/SKILLS.md` lists each skill in one table row (purpose, trigger,
invocation mode, owner of its prose). A new skill adds its row in the same commit; the
`Instruction Budget` gate fails a skill directory with no row, a row with no directory, and an
Invocation cell that disagrees with the frontmatter.

## 5. Rules (`.claude/rules/`)

- An unscoped rule is part of the always-loaded budget: it holds only binding sentences and
  pointers.
- A scoped rule names the narrowest `paths:` that are true of it and stays readable whole (§3).
  Its first paragraph says what it binds; the rest is the detail a reader needs at that path.
- `paths:` frontmatter must parse (F6): a typo makes the rule always-loaded, silently.
- Every binding line of a scoped rule that a lane must obey is also reachable by a lane (§2).
- No `@path` outside backticks (F5).

## 6. Ownership

| Surface                                                                                                               | Owner                                                   |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| This document: the decision tree, the budgets, the conventions, the maintenance procedure                             | `repo-toolchain-architect`                              |
| The Instruction Budget gate and its baseline under `scripts/baselines/`                                               | `repo-toolchain-architect`                              |
| The shape of `.claude/skills/` (naming, frontmatter, size, invocation mode, supporting files) and `.claude/SKILLS.md` | `repo-toolchain-architect`                              |
| `.claude/rules/` loading (`paths:` scopes, sizes) and the rules on toolchain surfaces                                 | `repo-toolchain-architect`                              |
| The hooks (`scripts/hooks/`) and `.claude/settings.json`                                                              | `repo-toolchain-architect`                              |
| `AGENTS.md`, `scripts/lib/agent-instructions/` and the copies it renders (§12); `docs/contributing/guards.md`         | `repo-toolchain-architect`                              |
| The PROSE of a skill that operates on another agent's surface                                                         | that surface's owner (root `CLAUDE.md` ownership table) |
| `.claude/agents/*.md`                                                                                                 | `agent-maintainer`                                      |
| A lasting lesson: the skill, rule, document or gate its next reader meets (§2)                                        | that surface's owner                                    |

The prose owners follow these conventions and budgets. `repo-toolchain-architect` reviews the
shape of every new skill, rule or hook before the wave that adds it merges, and may refuse one
that breaks §2 to §5; a disagreement over prose goes to the prose owner, over placement to this
document's owner, and to the founder only when the two cannot agree.

## 7. Maintenance procedure

**When an instruction is added or grows** (a rule, a skill, a hook, an agent-prompt section, a
`CLAUDE.md` line), the author's change-set:

1. Runs it through §2 and says in the commit body where it went and why, in one line.
2. Keeps every budget of §3: the `Instruction Budget` gate fails otherwise, against
   `scripts/baselines/instruction-budget.json`. A change that shrinks a file lowers its ceiling in
   the same change-set (`bun run scripts/drift/check-instruction-budget.ts --update-baseline`).
3. For a skill: §4 checklist, an entry in `.claude/SKILLS.md`, and `repo-toolchain-architect`'s
   shape review before merge.
4. For a rule or a skill: `bun run build:agent-instructions`, and a new one is published or withheld
   in `scripts/lib/agent-instructions/manifest.ts` (§12). For a path-scoped rule whose binding lines a lane needs: the agent prompt or bridge path of §2.
5. For a hook: a test that it denies one command it must deny and allows one it must allow, and
   that it fails open on unparseable input. The unit test is the proof a branch can carry; the
   live proof cannot come earlier than the merge, because Claude Code reads the hooks of
   `.claude/settings.json` from the session's project directory when the session STARTS. A hook
   committed on a branch governs nobody, and a hook merged to `main` governs only the sessions
   started after the merge: check it live in a fresh session, never in the one that merged it.

**Raising a budget.** Only in its own commit (`chore(harness): raise <key> to N`), a hand edit of
`scripts/baselines/instruction-budget.json` touching nothing else (`--update-baseline` never
raises), with the reason in the body: what was added, why it must be always-loaded or in
that file, and what was tried first. A hard cap is never raised. Lowering a ceiling rides with
the change that earned it.

**Clearing an exception.** The change that brings a file back under its hard cap deletes its
`exceptions` entry (`--update-baseline` does it); the gate says so on every run until then.

**On a Claude Code upgrade** that the changelog says touches memory, rules, skills, hooks or
subagents: re-read §1, re-run F3's observation (read one file in a sibling worktree, note which
rules load), and update the facts before anything relies on them.

## 8. Lanes and path-scoped rules

- Lanes work in sibling worktrees, where Claude Code loads **no** path-scoped rule (F3). The worktree
  rule bridge (§10) restores the scoping, at the cost of one Read per rule. It names the rule in the
  **lane's worktree**, whose branch may have changed it, and compares against `CLAUDE_PROJECT_DIR`,
  not the cwd (a harness-isolated subagent's cwd is its worktree, yet its rules come from the main
  conversation).
- A rule that binds "every agent except one" is one settings-level hook reading `agent_type`, not a
  frontmatter hook on each agent (F12).

## 9. Sizes

Read them off the gate: `bun run scripts/drift/check-instruction-budget.ts` prints every reading with
its ceiling, its hard cap and its distance to target. This page keeps no copy. The paths that load
three rules at once (`src/application/use-cases/pages/*`, `src/presentation/islands/runtime/*`) sit
level with the worst trigger: growing any of those rules needs a trim or a §7 raise.

## 10. The worktree rule bridge

`scripts/hooks/bridge-worktree-rules.ts`, a `PostToolUse` hook on `Read|Edit|Write|Bash`, wired
in `.claude/settings.json`. It answers F3 for lanes.

**Why `PostToolUse`.** Both tool events can return `additionalContext` (F15), but `PreToolUse` is
where permission decisions live (the worktree-isolation guard is one), and a context hook there
would sit in the same decision path for no gain. `PostToolUse` cannot block by construction, fires
only for a call that ran, and puts the reminder beside the result the agent is reading.

**What it does.** For a touched file inside a registered worktree (`git worktree list`) other than
the session's project directory (`CLAUDE_PROJECT_DIR`), sibling worktrees and harness worktrees
under `.claude/worktrees/` alike, it takes the file's path relative to that worktree, matches it
against the `paths:` of every `.claude/rules/*.md` **of that worktree** (`Bun.Glob`: `**`
crosses directories and dot directories, `{a,b}` braces), and returns one reminder naming the
matching rule files by absolute path in that worktree. A rule is named once per worktree, per
agent (`agent_id`, or `main`), per session: one empty marker file per key under
`$TMPDIR/sovrium-rule-bridge/<session_id>/`, created with `wx` so concurrent hooks cannot both
win. Nothing is written to the repository.

**What it guarantees.** A lane that Reads, Edits or Writes a file its rules cover is told which
rules apply, where to read them, on its first touch, in the main conversation and in every
subagent.

**What it does not guarantee.**

- **It reminds; it cannot force a Read.** The agent may ignore the reminder, and nothing checks.
- **It fires after the first touch**, never before: an instruction that must bind before a lane
  opens any file still belongs in the agent prompt or the brief (§2).
- **It names, never inlines.** Inlining would undo §3 and break the 10,000-character cap (F15).
- **Once per session means once.** After a context compaction the reminder is not repeated.
- **`Bash` is covered narrowly**: one plain `cat`, `head`, `tail`, `less`, `bat` or `sed -n` of a
  single file, with no pipe, redirection, chaining, substitution, glob, `~` or `$`. Everything
  else is skipped, because naming rules for a guessed file is worse than naming none. `Grep`,
  `Glob` and `NotebookEdit` are not covered.
- **Rules without `paths:`** (and rules whose frontmatter does not parse, F6) are already loaded
  everywhere and are never named.
- **It fails open, silently**: unparseable input, no `session_id`, git not answering, an
  unreadable rule, an unwritable temp directory. It always exits 0. Escape hatch:
  `SOVRIUM_DISABLE_RULE_BRIDGE=1`, or delete the `PostToolUse` block.

**Writing a lane brief.**

- **Until the hook is on `main`** (hooks are read from the session's project directory, so a hook
  committed on a branch governs nobody): name in the brief the rules the lane's surface triggers
  and tell it to Read them in its own worktree, by path (`<worktree>/.claude/rules/layout.md`).
- **After it lands**: the brief no longer lists every rule. It still states, in its own words,
  any binding sentence the lane needs before its first file touch (gate mode, bans, the commit
  type), and it may still say "Read `<rule>` first" for the one rule the whole lane is about.
- **`layout.md` is the exception, always named.** A lane that may write under `src/`, `scripts/`
  or `eslint/` gets a "Read first" line for `<worktree>/.claude/rules/layout.md` § Shapes to
  refuse, whatever else the brief drops: when the lane creates a file, its first touch IS the
  write, so the bridge's reminder lands beside a file already placed (found by the E5 probe,
  2026-12-06). The `briefing-a-lane` template carries the line verbatim. A pre-write reminder
  would need a `PreToolUse` context hook on `Write`; none exists, and §10's reasons for staying
  on `PostToolUse` still hold.

**Proof.** Unit and end-to-end tests in `scripts/hooks/bridge-worktree-rules.test.ts` (a real
repository, a real sibling worktree, recorded payloads on stdin). Observed 2026-12-04 in a
headless session started in a throwaway repository with the hook passed by `--settings`: the
main conversation quoted the reminder for a read in the sibling worktree, the `Explore` subagent's
read produced a second one, and the rule's body was not loaded natively (F3 re-observed).

**The check after the merge to `main`** (a running session keeps the hooks it started with):

1. In the primary checkout: `bun test scripts/hooks/bridge-worktree-rules.test.ts`.
2. Start a fresh Claude Code session in the primary checkout and Read a file under `scripts/` of
   any live sibling worktree (`git worktree list`). The tool result must carry a
   `PostToolUse:Read hook additional context` naming that worktree's `.claude/rules/layout.md`
   and `.claude/rules/quality-gates.md`. Read the same file again: no second reminder.

## 11. The rule hooks

An instruction §2's first question answers "yes, and it is an event" is a hook. Each is one file under `scripts/hooks/` with a co-located test, wired in
`.claude/settings.json`, failing open on every ambiguity, with its own escape hatch read from the
environment Claude Code was started with (a prefix on one command never reaches a hook). One hook
differs on both: `enforce-contributor-role.ts` reads an absent or unreadable role as
`contributor`, and its way out is the role, which the person declares with `bun run setup`. The
per-hook table, what each denies and allows and the escape-hatch names, is in
`docs/architecture/claude-md/agent-routing-and-worktrees.md`; this section records the placement
decisions and the limits.

| Hook                                 | Event                  | The instruction it replaces                                                                                      |
| ------------------------------------ | ---------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `enforce-bash-worktree-isolation.ts` | `PreToolUse`, `Bash`   | R2's absolute-path hazard for shell writes: a redirection, `cp`/`mv`/`rm`/`sed -i`, a mutating `git` into main   |
| `enforce-contributor-role.ts`        | `PreToolUse`, `Bash`   | under the contributor role: no push to the canonical repository, no pushed tag, no `release:` commit             |
| `enforce-e2e-scope.ts`               | `PreToolUse`, `Bash`   | `e2e-scope.md`: no direct Playwright run, no `SOVRIUM_FULL_REGRESSION`, outside `release-manager` (F12)          |
| `enforce-no-wait-loop.ts`            | `PreToolUse`, `Bash`   | `parallel-gates.md`: no loop that sleeps and checks; wait with `--wait`, the foreground or a background task     |
| `enforce-commit-classification.ts`   | `PreToolUse`, `Bash`   | the two mechanical commit rules: never mix product and non-product paths; no bumping type without a product path |
| `add-license-header.ts`              | `PostToolUse`, `Write` | "run `bun run license` after creating files", for the file just written                                          |
| `subagent-context.ts`                | `SubagentStart`        | a brief's restatement of where the subagent runs: its cwd, checkout or worktree, branch, and the lock holder     |

**The worktree anchor** (`scripts/lib/worktree-facts.ts`). F16 left the isolation guards blind for
the commonest lane: a subagent briefed with `../sovrium-<slug>` keeps the primary checkout as its
cwd, so a guard keyed on the cwd could not tell it from the router, which writes main legitimately.
The anchor keys on `agent_id` instead: an agent's first `Write`/`Edit` into a linked worktree, or
its first `Bash` command starting with `cd <worktree>` or `git -C <worktree>`, records that
worktree for the agent (per session and agent id, in the system temp directory), and from then on
both isolation guards treat the agent as working there. The main conversation carries no
`agent_id` and is never anchored; an anchor whose worktree was removed is ignored. No folder of
the primary checkout is exempt.

**Its stated limit.** The anchor is learnt from the agent's own calls, so it protects nothing
before the first one. A subagent whose FIRST write is the misrouted one has no anchor and passes.
That is why the R2 line still asks every agent to confirm `git rev-parse --show-toplevel` before
its first write, and why a brief still opens with the literal `git worktree add` or `cd` line. The
guard closes the gap the cwd left for every write after the first touch; it does not make the
first touch safe.

**The permission policy** (`.claude/settings.json`, same wave). `permissions.allow` carries the
read-only commands every agent runs, shared by all agents so that a lane is not stopped by a
prompt for `git log` or a drift census: the read forms of `git` (`status`, `log`, `diff`, `show`,
`merge-base`, `rev-parse`, the listing forms of `branch` and `worktree list`) and the repository's
read-only scripts (`ids:next`, `worktree list`, `integrate:lanes status`, `gates:lane --plan`,
`check-drift.ts`, `check-layout.ts`, `check-instruction-budget.ts`, `analyze-commits --dry-run`).
Nothing that writes, pushes or deletes is on it. Claude Code checks a redirection's target apart
from the rule that allowed the command, so `git log > file` still asks; `git … --output=<file>`
writes without a redirection, and is therefore the policy's one `ask` rule. The `deny` list is a
backstop, not the rule (it does not see `sh -c` or a script).

**Retired.** The `/license` command (`.claude/commands/license.md`): the `PostToolUse` hook stamps
the header on the file just written, so a command a person types to do it afterwards had nothing
left to do. `bun run license` stays, for the whole tree.

**What stays prose.** R1 routing, the gate mode of a lane, which commit TYPE and scope to choose,
and the description a stranger reads: none is decidable from a tool call's input, so each stays an
always-loaded line or a skill (§2).

**In another tool** no hook runs. `docs/contributing/guards.md` gives, for each hook, the command that
finds the same mistake; `Committed Guard Rules` and the commit analysis of `gates:lane` hold on files
and commits what three hooks hold on calls. A new hook adds its line to that page in the same
change-set.

**Checking them live.** §7 item 5: a hook proves itself only in a session started after its merge
to `main`. After merging this programme, start a fresh session in the primary checkout and, from a
subagent briefed with a sibling worktree, confirm one denial per `PreToolUse` hook (a `bunx
playwright test`, a `git commit` staging `src/` beside `eslint/`, a `touch` into main after a
`cd` into the worktree), the `SubagentStart` block in the subagent's context, and a header on a
new `scripts/` file. The bridge has its own check (§10).

## 12. One source for every tool (2026-12-23)

The repository is public and a contributor may use any AI coding agent. Each instruction keeps one
hand-edited source, chosen so that nothing Claude Code loads by itself has to be opened by hand:

| Family    | Source, written by hand          | Copy, generated                                                            | Why this way round                                                                                               |
| --------- | -------------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Root file | `AGENTS.md`                      | none: `CLAUDE.md` imports it (F5)                                          | The import costs what it holds and loads for every subagent, so moving the shared text there loses nothing       |
| Pointers  | `AGENTS.md`                      | `GEMINI.md`, `.github/copilot-instructions.md`, `.cursor/rules/agents.mdc` | Each tool looks for its own file name (F17)                                                                      |
| Rules     | `.claude/rules/*.md`             | `docs/contributing/rules/`                                                 | `paths:` loads a rule from there and nowhere else (F2). A one-line loader would make an agent open a second file |
| Skills    | `.claude/skills/<name>/SKILL.md` | `docs/contributing/playbooks/`                                             | The body arrives when the skill is invoked (F8). A skill that only names a playbook would not carry it           |

`bun run build:agent-instructions` writes the copies from `scripts/lib/agent-instructions/`: `manifest.ts`
says what is published, what is withheld and why, and what a copy words differently; `transform.ts`
rebases links, turns a skill's name into its playbook and refuses a copy that still holds wording only
Claude Code or the maintainer can follow. `Agent Instructions Drift` compares.

- **A copy never says more than its source.** An edit in the manifest rephrases an action only one tool
  can take, or leaves out a passage that is the maintainer's (the machine lock, the lane cap, the
  release). A change of meaning is a change of the source.
- **`references/` are not copied**: a playbook links to the skill's own folder.
- **What is the maintainer's stays in `CLAUDE.md`**, under "Maintainer only".
