---
name: briefing-a-lane
description: Use when a router is about to delegate a task to a lane agent (a parallel worker in its own worktree) and needs the brief. Produces a complete, paste-ready lane brief for a named owner and task — worktree line, GATE MODE lane, bans, peers, commit rules, report format. Not for merging lanes back (use integrate-lanes).
argument-hint: '<owner-agent> <task in a sentence> [--base <branch>] [--slug <slug>]'
---

# Briefing a lane

A lane sees only its brief, `CLAUDE.md` and the unscoped rules. It does **not** see a path-scoped
rule until it has touched a matching file (the rule bridge reminds it after the first touch, and
only in sessions started after the bridge reached `main`), and it sees no memory of the session's
user. So everything the lane must obey before its first write goes **in the brief, in words**.
Contract: `.claude/rules/parallel-gates.md`. Conventions: `docs/architecture/patterns/harness-context.md` §2, §10.

## Live context

Worktrees registered right now (read in the session's checkout; a lane's own path is not this one):

!`git worktree list 2>/dev/null || true`

`<primary>` below is the first path of that list, the primary checkout. Write it out in full in
the brief: a lane must never have to guess an absolute path.

## Before writing the brief

1. **Count the running agents.** At most **4** lanes per session. At 4, park the task; do not launch.
   The cap is a ceiling, not a target: on a smaller machine the limit is the memory `bun run doctor`
   reports, and one lane is the usual number.
2. **Owner.** Take it from the ownership table in the root `CLAUDE.md`. One owner per lane; a task
   spanning two owners is two lanes, or one loop owner who delegates.
3. **Base.** `main` by default. Cut from an integration branch (`chore/integrate-<slug>`) only on
   purpose, and say so in the brief: such a lane inherits every peer commit merged there, so its
   diff against `main` is not its own work (`git merge-base main <branch>` shows the real base).
4. **Slug and branch.** `<type>/<slug>`, `<type>` a non-bumping conventional type unless the task
   is a user-facing capability or a bug fix wanted in the changelog. Worktree path
   `../sovrium-<slug>`, a sibling of the primary checkout. Check the list above: the slug must be new.
5. **Peers.** From the worktree list and your own running agents: each peer lane's slug and the
   files or directories it holds. The lane may not edit them.
6. **Rules to Read by name.** Which `.claude/rules/*.md` the lane's surface triggers (open a few
   `paths:` frontmatters; `data-loading.md` for a read, island, write, navigation or automation;
   `server-capacity.md` as well for admission, cancellation, an export or SQL; `issues.md` for
   tracker work; `e2e-snapshots.md` for snapshot baselines). Name the rule ids the task makes true
   (`DL3.6`, `SC2.1`): the lane reports them, and the integration flips their tags. Name them as paths **in the
   lane's worktree**. **`layout.md` is not optional**: a lane that may write under `src/`,
   `scripts/` or `eslint/` gets the template's layout line verbatim, even when the task looks
   placement-free. The rule bridge names it only *after* the first touch, and for a new file the
   first touch is the misplaced write itself.
7. **Ids.** Will the lane add a `DEC-`, an ADR or a spec id? Then the brief carries `bun run ids:next`.
8. **Scratch files.** Lanes started by one session share its scratchpad directory. Name each lane
   its own subdirectory in the brief, or one lane overwrites another's script and runs it in the
   wrong tree.
9. **Domains.** A runtime change ends with `TOUCHED DOMAINS:`; a tooling or prose change ends with `none`.

## The brief

Fill every `<…>`. Drop a line only where the note beside it says so. Keep the bans **verbatim**,
in a contributor's clone too: a lane there never pushes either. The person who briefed it merges
the lanes into one branch and types `/open-pr` for that branch, once.

````markdown
GATE MODE: lane
<If the lane touches islands, page reads, writes, automations or exports, verbatim:>
PERF: the server computes; a window plus the true total; closed content unread; read the rule files CLAUDE.md "Data loading and performance" names.

<One paragraph: the task, why, and what "done" means. Authority documents by path.>

## Worktree (create it yourself, before the first write)
```
git -C <primary> worktree add ../sovrium-<slug> -b <type>/<slug> <base>
```
Work only in `<primary>-<slug>`, with explicit worktree paths in every
command and every Read/Edit/Write (Bash cwd resets between calls; an absolute path into
`<primary>/...` writes to main). Run `bun install --frozen-lockfile`
there. Scratch files go in `<scratchpad>/<slug>/`, which no other lane uses. Run `git status` in the worktree after the first edits: clean means your writes went elsewhere.
If your base carries `scripts/dev/worktree.ts`, `bun run worktree new <type>/<slug> --base <base>`
from `<primary>` does the same and also writes a `.env.local` with free helper ports; the skill
`worktree` says when to `adopt` a file dirty in the primary checkout. Before each commit run
`bun run worktree predict-clobber` in your worktree and re-apply any `PEER` line it prints.
<If base is not main:> This worktree is cut from `<base>` on purpose; it carries peer commits
that are not yours — measure your change against `<base>`, never `main`.

## Bans, verbatim
NEVER use `git stash`. NEVER `git add -A`, `git add .` or `git add --all`; stage explicitly.
NEVER a pattern kill (`pkill`, `killall`); kill by PID only. Never push, open a PR or cut a release.
NEVER write a loop that sleeps and checks, on anything: a process, a log or output file, a port (`until … sleep`, `while … sleep`). If the line never comes it runs for days and your finished work looks unfinished. Wait only with the tool's own `--wait`, in the foreground, or as a background task whose completion re-invokes you.
Do not remove the worktree: the router merges and removes it.

## Peers running now (do not edit their files)
- `<slug>` (`<owner>`): <files or directories it holds>
<or: none>

## Read first, in your worktree
<Required, verbatim, if the lane may write under `src/`, `scripts/` or `eslint/`:>
- `<primary>-<slug>/.claude/rules/layout.md`, § Shapes to refuse at least, before your first
  write (it does not auto-load in a sibling worktree): where each new file goes.
<Required, verbatim, if the PERF line is in the brief:>
- `<primary>-<slug>/.claude/rules/data-loading.md` — rule ids <DL…> apply; long form beside it.
- `<primary>-<slug>/.claude/rules/server-capacity.md` — <if admission, cancellation, export or
  SQL:> rule ids <SC…>; reviewed against `docs/architecture/patterns/performance-checklist.md`.
- `<primary>-<slug>/.claude/rules/<rule>.md` — <why>
<or, only for a lane writing nowhere under those trees: no path-scoped rule applies>

## The work
1. <…>

## Gates (lane mode)
While coding, run only what you are working on: `bun test:e2e -- <file> --grep <ID>` and
`bun test:unit <pattern>`. No `gates:lane`, whole `test:unit` or whole `check-drift.ts` between
edits, and no baseline pass: your base was gated when it landed.
ONCE, when your code is finished and committed: `bun run gates:lane --base <base>`, as a background
task whose completion re-invokes you. Two passes at most run on the machine: past that it queues and
starts by itself, so never start a second one and never retry by hand.
<If a read, island, write, navigation, automation, export, admission or SQL changes:>
Once too, then: `bun run perf:check --counts --shape <name> --wait`.
After a red, fix it and re-run ONLY what was red (the pass ends with those commands), not the whole
pass. A red that looks like load (a drift check reported UNKNOWN, a unit timeout) is noted and re-run
alone once, at the end: passing alone, it is load, so say so in the report instead of "fixing" it;
still UNKNOWN, report it as UNKNOWN, never as green.
Never `bun run quality`, never `bun test:e2e:domain`.
<If ids may be allocated:> Take every DEC, ADR and spec id from `bun run ids:next`, never from
"the highest on my branch, plus one".

## Commits
Conventional, non-bumping by default (`chore(<area>):`, `docs:`, `test:`); `feat:`/`fix:` only
for <reason, or delete>. Never mix product paths (`src/`, `drizzle/`, `scripts/build/`,
`desktop/`, `figma-plugin/`, `Dockerfile`, `install.*`) with non-product paths in one commit
(`specs/` may ride with the `src/` it covers). Write each body to a file and commit with
`git commit -F <file>`. Commit everything; leave the branch for a local merge.
Merge once: your branch goes into the programme's integration branch, and reaches `main` only when
the whole programme ends. Do not merge `main` into it unless you need a commit that landed there or
must resolve a conflict; gate only your own diff, and report a red that reproduces at your merge
base as inherited instead of fixing it.

## Final report
What changed and why, file paths absolute; the rule ids it makes true; any file adopted from the primary checkout; commit SHAs; the summary of your one `gates:lane` pass with every
red (and its re-run), UNKNOWN or load label explained; anything left for another owner, routed by name.
End with the line `TOUCHED DOMAINS: <specs/ dirs, e.g. tables/views>` or `TOUCHED DOMAINS: none`
(`bun test:e2e:domain --suggest --base <base>` proposes it).
````

## After launching

- Record the lane (slug, branch, owner, files held) so the next brief can list it as a peer.
- **Never message a lane that is waiting on its own delegate.** Any message resumes it, and it
  hands back early and incomplete. Wait for its report.
- Never discard a lane's uncommitted work before its report: ask it, or wip-commit it first.
- When every lane has handed back, merge with the `integrate-lanes` skill. Nothing reaches `main`
  before that: not a lane that finished early, not a closed wave (merge-once,
  `.claude/rules/parallel-gates.md`).
