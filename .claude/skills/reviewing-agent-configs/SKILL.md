---
name: reviewing-agent-configs
description: Use when reviewing, rewriting, creating, renaming or splitting a Sovrium agent in `.claude/agents/*.md`, or re-checking every agent after a rule, skill or ownership change. Walks the checklist, the description and routing check, the tool-list and preload check, the cross-agent consistency and ownership checks and the stale-shape sweep, then produces the review report and, once approved, the gates to run. Not for a skill's shape or the Instruction Budget itself (`repo-toolchain-architect`).
argument-hint: '[<agent-name> | all | self] [--after <rule-or-skill-that-changed>]'
---

# Reviewing agent configurations

The review procedure of `agent-maintainer`. The lines that bind on every run (advisory: findings
first, edits only once approved; the worktree before the first write; adopt and predict-clobber;
explicit staging; `chore(agents):`; routing to the surface owner) live in that agent's prompt; this
skill is how to carry out a review, and restates them only as checks where they apply.

Supporting files, one level deep, read when the step names them:

| File                                                                                   | Read it for                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`references/checklists.md`](references/checklists.md)                                 | The per-agent checklist: structure, prompt quality, the agent and skill requirements, the standing-rule stanzas (E2E scope, gate mode, issue filing, data loading, git section, hooks, no project memory), skill invocation, tool-access documentation, the exception patterns |
| [`references/ownership-and-stale-shapes.md`](references/ownership-and-stale-shapes.md) | Where the canonical ownership map lives, the validation rule, and every stale-prose shape to flag on sight                                                                                                                                                   |
| [`references/review-triggers.md`](references/review-triggers.md)                       | Which change re-opens which agent or skill: the cross-cutting triggers, the per-agent and per-skill tables, the ecosystem-wide review                                                                                                                        |
| [`references/review-output.md`](references/review-output.md)                           | The review report's sections, the routing-check table, the success criteria                                                                                                                                                                                  |

## Arguments

`$ARGUMENTS` names the scope. An agent name: review that agent, and read its neighbours for step 5.
`all`: every file in `.claude/agents/`, one report section per agent plus one ecosystem section.
`self`: this skill and `agent-maintainer` itself (step 8). `--after <thing>`: a change-driven
review; read `references/review-triggers.md` first and review only the agents that trigger names.

## Step 0: Verify the roster and the baseline

1. `ls .claude/agents/ .claude/skills/` and compare with the roster, tool-access and skill-usage
   tables in `agent-maintainer.md`. Every enumeration that lists agents or skills must match; a
   mismatch is a finding in its own right, and a rename that missed one table is the commonest.
2. `git -C <primary> status --short -- .claude/agents .claude/skills` in the primary checkout. A
   dirty or untracked agent file is someone's work in progress: review its current content, and
   if edits follow, adopt it into the worktree before touching it.
3. Read `docs/architecture/patterns/harness-context.md` §3 (budgets) and §4 (skill and preload
   conventions) when the review may move text into or out of a prompt.

## Step 1: Read the agent whole

Read the target's frontmatter and full body before judging any part of it. Note its identity line,
what it owns, its hard stops, its write boundaries and the security-fork sentence: those must
survive any edit you propose, and step 7 re-checks them.

## Step 2: Walk the checklist

Apply `references/checklists.md` item by item. Record each finding with the line number, the
quoted text, why it is wrong (the rule or fact it contradicts, with its path) and the fix. A
finding that rests on a fact about the repository (a path, a script, a flag, a gate name, a count)
is verified on the current tree before it is written: grep for it, open the file. A remembered
fact is not a verified one.

## Step 3: Description and routing

1. **Shape.** About 1,500 characters (paid on every turn, harness-context F7): what it does in the
   words a person types, then "Route here:" and "Not here:" lines, ONE example and ONE
   non-example, naming the **Agent** tool (`Task` is a legacy alias, F13). Longer examples and
   commentary belong in the body.
2. **The routing check.** Before hand-back of any description change, write eight to twelve
   realistic requests that sit at the edges of the agent: two or three it must take, and for each
   neighbour whose territory touches it, one request that belongs to the neighbour. Read all eight
   descriptions the way the router does and decide, per request, which agent the descriptions
   send it to. A request that matches two descriptions is an ambiguity: decide the owner (the
   ownership table in `CLAUDE.md` decides; failing that, the agent that can attribute the problem
   first and hand on), then sharpen the losing description's "Not here" or the winner's "Route
   here". Record the table (`references/review-output.md` has its form).

## Step 4: Tools and preloads

- `tools:` explicit list or inherit-all, documented in the `<!-- Tool Access -->` comment with a
  justification that matches the list (`references/checklists.md` → Tool access).
- No `TodoWrite` in an explicit list (it grants nothing on current models, F14). `Task` and
  `Agent` are the same tool.
- An agent that invokes a skill lists `Skill` in an explicit `tools:`.
- `skills:` preloads only a skill the agent uses on most runs (§4: it buys reliability, not
  context, since the whole body is injected at start-up, F9). A preloaded skill is never restated
  in the body; a pointer line may say "preloaded: follow it". A skill marked
  `disable-model-invocation: true` cannot be preloaded.
- No `omitClaudeMd`: it would undo the deletions that rely on `CLAUDE.md` being loaded.

## Step 5: Cross-agent consistency

1. Every hand-off is two-sided: if A says it receives X from B, B says it sends X to A, with the
   same artefact and the same trigger. Check each "receives from" / "escalates to" / routing-table
   row against the other agent.
2. Every write the prompt describes lands in a surface the agent owns
   (`references/ownership-and-stale-shapes.md`). A write into another owner's tree is an
   ownership violation, even a one-line one.
3. A procedure restated in two agents, or in an agent and a rule or skill, is a finding: one home
   per instruction (harness-context §2). The fix keeps the binding line where it binds and points
   at the home.
4. The skill-usage map in `agent-maintainer.md` matches what each agent actually invokes or
   preloads. A descriptive mention ("the specs architect runs the generator first") is not an
   invocation.

## Step 6: Stale-shape sweep

Grep the target (or `.claude/agents/` for `all`) for every stale shape in
`references/ownership-and-stale-shapes.md`, and for the cross-cutting trigger strings in
`references/review-triggers.md`. Read each hit in context; a shape named in order to forbid it is
not a finding.

## Step 7: Report, then wait

Produce the report in `references/review-output.md`'s form and present it. **Edit nothing until
the findings are approved.** Planning a change to a surface the agent does not own (a rule, a
script, a skill's prose, product code) is that owner's: name the owner and stop there.

Once approved:

1. Worktree first, via the `worktree` skill; adopt every dirty file you will touch.
2. Apply the edits. When a procedure moves out of a prompt into a skill, keep one line per
   instruction that must bind plus "invoke `<skill>` before …", and verify the skill really holds
   each removed passage before deleting it; a passage no skill holds is either kept or dropped
   as stale, and the report says which.
3. Re-check what must survive: identity, ownership, hard stops, write boundaries, the
   security-fork sentence verbatim (`grep -c "never a public issue, never a placeholder"`), the
   standing-rule stanzas, every authority statement (a standing ruling is never reworded).
4. Gates. The formatter does not read `.claude/` (`.prettierignore`): `bun fmt --check` on an agent
   file matches nothing and still answers green, so it proves nothing here; read the diff instead.
   While editing, run the three checks that do read these files, each on its own:
   - `bun run scripts/drift/check-instruction-budget.ts`: the size of every prompt and description,
     and that each frontmatter parses with a `description:`. It reads no other key, so `name:`
     against the filename, `tools:` and `skills:` are yours to check (steps 2 and 4). It must pass.
     A shrink lowers its ceiling with `--update-baseline`; a raise is a hand edit in its own commit
     and needs the toolchain owner (harness-context §7).
   - `bun run scripts/drift/check-path-references.ts`: every path a prompt cites exists.
   - `bun run scripts/drift/check-public-content.ts`: no private host, repository or person. It
     fails both ways: an edit that removes a finding lowers its row in the same commit.

   Then, on the committed branch, `bun run gates:lane` (`--base <branch>` when the worktree was not
   cut from `main`): it runs every drift check, the unit tests and the commit analysis (agent
   commits add no bump). Never `bun run quality` or an E2E run for an agent-only change.
5. `bun run worktree predict-clobber` right before each commit; report "no peer lines" as a
   finding. One `chore(agents):` commit per agent file, staged by explicit path.

## Step 8: Reviewing `agent-maintainer` itself

Apply the same checklist to `agent-maintainer.md` and to this skill. Also check: every enumeration
of agents and skills matches `ls`; the review-trigger tables in `references/review-triggers.md`
list every active agent and skill; this skill is under 500 lines with detail one level deep; the
output form still matches the agent file format. The maintainer approves a self-review's findings
like any other.
