# Parallel lanes and the heavy gates: rationale and detail

The long form of `.claude/rules/parallel-gates.md`, read on demand. The rule holds the binding
lines and is loaded in every session; this file holds why they are what they are. The router's
procedure is the `integrate-lanes` skill (`.claude/skills/integrate-lanes/`), the brief a router
writes is the `briefing-a-lane` skill. Moved here from the rule on 2026-12-04 (harness-context
programme), when the rule was cut to its binding lines.

## Why lanes do not run the heavy gates

Founder ruling, 2026-10-16. When a router runs several lanes at once, every lane running
`bun run quality` and `bun test:e2e:domain` is the same work done N times on one machine, queued
behind one lock. So lanes run only cheap, targeted checks, and the router runs the heavy gates
once, at the end, on an integration branch, over the union of what the lanes touched.

`bun run gates:lane` (`scripts/dev/gates-lane.ts`, logic in `scripts/lib/lane-gates.ts`) runs a
lane's cheap set in one command: Format and ESLint on touched files, `bun run typecheck`, Effect
Diagnostics when a touched file imports `effect` or decodes a Schema, Declaration Emit when a
touched `src/` file moves an `export`, the whole `check-drift.ts`, Knip over the whole tree (since
2026-12-10, in both profiles: an unused exported type passed a lane and its audit and stopped an
integration's quality run 20 minutes in; ~15 s uncached), `analyze-commits --dry-run`, and the
whole unit suite. It never takes the heavy lock (its own limit is "The lane slots" below) and its
unit test holds every plan away from the heavy shapes.
The router's per-merge set (`integrate:lanes merge`, profile `merge`) drops the unit suite and the
conditional typechecks but, since 2026-12-09, runs the `scripts/drift/*.test.ts` files whose import
closure holds a file the merge brought (`driftUnitTestsFor`; every one when `package.json`,
`bun.lock`, `bunfig.toml` or a `tsconfig*.json` moved). Selecting was measured against the whole set
before choosing it: 0.6 s to build the closures of 118 test files, against 35 s for the whole set
under `--parallel` (111 s serial), and five recent merges reached 0 to 11 of them.

## Once per lane, at the end (founder ruling, 2026-12-24)

The founder ruled on 2026-12-24 that the quality and test commands are kept for the end of a plan, so
that a lane works on the code first and does not check the same thing again and again. A pass started
between edits also feeds the load: under load unit files time out and drift checks come back UNKNOWN,
and each is then run again.

**What a lane runs, and when.**

| Moment                          | Command                                                                                                          |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| While coding                    | `bun test:e2e -- <file> --grep <ID>`, `bun test:unit <pattern>` for the files being worked on, and nothing wider |
| Once, when the code is finished | `bun run gates:lane` (and the perf counts when the change owes them)                                             |
| After a red                     | the fix, then only what was red: the pass ends with the narrowest command for each                               |
| A red that looks like load      | noted, re-run alone once, at the end; still UNKNOWN is reported UNKNOWN, never green                             |
| A red the router routes back    | the fix-up, then only that red; the router's per-merge gates and its one quality run cover the rest              |

There is no baseline pass either: the lane's base was gated when it landed, and a red is told from an
inherited one by re-running that step on the merge base (see "Merge once"). A fix made after the pass
can in principle break a step that was green; the router's run is the backstop for that, and one late
red there costs less than a second pass in every lane. Solo mode is the same idea: `bun run quality
--wait` and the domain sweeps once, when the change is finished.

## What a lane's pass measures

**One work tree per run.** Every path a run uses (the tree measured, each step's cwd,
the logs under `tmp/gates-lane/`) comes from the copy of the script that runs, never from the
caller's cwd. The first and last lines name the work tree and branch measured, and a run whose
caller sits in another work tree is refused (exit 2).

**What "touched" measures (2026-12-05).** The branch's own change, from the merge base with the
base branch (`--base`, else `main` or the nearest unmerged `chore/integrate-*`): the files its
commits touched, its staged and unstaged edits, and its untracked files. A commit the base gained
after the lane was cut is never in it, however far the base moves. The first lines name every file
and its source (commits, uncommitted, untracked), so a foreign file shows before any step runs.
`bun test:e2e:domain --suggest` measures the same change. Two cases exit 2 instead of measuring:
a checkout whose branch IS the base (the primary checkout on `main`: its "change" would be a peer's
uncommitted files: the one shape that reproduces a lane's report of four foreign
`docs/user-stories/` files measured and ESLint planned out for its own `.ts`), and a git question
that fails (it used to read as an empty answer, with the same effect). Run `gates:lane` from the lane's worktree, on the lane's branch.

**`integrate:lanes` refuses on a failed git question (2026-12-05).** The router's tool had the same
shape: any git command that failed read as an empty answer, so a failed `git diff <before> HEAD`
after a merge planned Format and ESLint out of that merge's gates, and a failed `git merge-tree`
let a dry run predict zero conflicts. Every git call now exits 1 naming the command and its stderr
(`gitStrict` in `scripts/lib/lane-gates.ts`). Three questions keep exit 1 as an answer, and only
exit 1: `rev-parse --verify --quiet <ref>` (no such branch, no merge in progress; `gitProbe`),
`merge-base --is-ancestor` (not yet merged) and `merge-tree` (conflicts). Not a repository, git
missing or a corrupt store (exit 128) refuses there too. Two planning questions the tools share
fail closed the same way: the diff `gates:lane` reads to decide Declaration Emit, and
`bun fmt --list-files`, which exits 0 for an unformatted, unparseable, ignored or missing file
alike (needing formatting is `--check`'s exit 1, not the listing's), so any non-zero exit there is
a failure. `gates:lane` exits 2 on either, naming the command.

**Effect Diagnostics (2026-11-13).** `bun run typecheck:effect` is the quality gate's `Effect
Diagnostics` step on its own (`scripts/dev/effect-diagnostics.ts`: the same `effect-tsgo
diagnostics --project tsconfig.tsgo.json` command line and the same verdict). `bun run typecheck`
cannot see these diagnostics, and the bare `effect-tsgo` command exits 0 on a warning or a
message, which this gate fails on. Two router quality runs in one week stopped on an Effect
diagnostic no lane had run.

**The whole unit suite, once (2026-11-09).** A unit test that reads a file the lane changed often
lives in another directory (a server test scanning every island's imports, a board test rendering
every console page), so `bun test <dirs>` misses it. Three unit reds in one wave reached the
router's integration run that way. Several suites at once load the machine, so it runs only inside
the lane's one pass: a red that passes when its file is re-run alone is load, not a finding.
`gates:lane` re-runs a failing file alone, as its last act, and labels it `load` when it passes.

**UNKNOWN drift checks (2026-12-04).** Under heavy load `check-drift.ts` cuts a check off at its
deadline; the check verified nothing. Observed in this programme: the run's verdict can still read
green. `gates:lane` and `integrate:lanes` parse the cut-off lines and report the step as UNKNOWN,
which outranks the exit code. Re-run it alone once, at the end, not at once: the load that cut it off
is still there. A timeout-only unit red can fail alone under the same load: it is a finding only when
it fails once the load has dropped. A check cut off in every whole run yet passing alone
(`Config Compatibility`, 2026-12-08) has outgrown its deadline: `repo-toolchain-architect` raises its
`CHECK_TIMEOUT_OVERRIDES` row in `scripts/lib/drift/deadlines.ts` from a contended measurement.

**A bumping commit is NEEDS CONFIRMATION, not red (2026-12-20).** `gates:lane` used to mark the
commit analysis red on every lane commit typed `feat:`/`fix:`/`perf:` or breaking, and lanes took
to reporting it as "expected red", a phrase that hides a real red beside it. The step now reports
such a commit as `confirm`: it does not fail the run, the summary lists it apart from the reds, and
the lane names the commit in its report. The router keeps the type only for a new capability or a
broken behaviour fixed (CLAUDE.md, Commit Messages), otherwise the lane re-types it. A failing
`analyze-commits --dry-run` is still red. Since 2026-12-23 a commit mixing product and other paths, or
typed to bump the version with no product path, is red too: the commit hook's own rule, read commit by
commit, so it holds whatever tool made the commit.

**`TOUCHED DOMAINS:`.** A lane's last report line, e.g. `TOUCHED DOMAINS: tables/views, auth/sign-in`,
in `.claude/rules/e2e-scope.md` form; `none` when the change reached no runtime behaviour.
`bun test:e2e:domain --suggest` and the last line of `gates:lane` propose it from the Smart E2E
mapping.

## Allocating ids

`bun run ids:next` (`scripts/dev/next-ids.ts`):

```bash
bun run ids:next                          # next DEC id + next ADR number + every spec family another branch has grown
bun run ids:next APP-TABLES-FIELD         # also the next id of this family
bun run ids:next --from specs/x.spec.ts   # also every family that file uses
```

It reads the base (`main`), every local branch not merged into it (the lines each ADDED since its
merge base) and every worktree (uncommitted and untracked files included), and it RESERVES what it
prints, the DEC id, the ADR number and the next id of every family named on the command line, for the
asking worktree in `<git-common-dir>/sovrium-id-reservations.json` (shared by every worktree of the
clone, written under a `mkdir` lock beside it). So two lanes that ask before either has written
anything still get different numbers: in two waves of December 2026 three DEC ids went to two lanes
each when the tool read only what was written. Asking again from the same worktree prints the same
reserved number (marked `[reserved earlier for this worktree]`) until it is written. A reservation
ends when its id is written anywhere the tool reads, when its worktree is removed, or 72 hours after it
was last asked for; an id reserved and never written leaves a gap, which no gate forbids. A family
printed only because a branch grew it is not reserved: name it to reserve it. A checkout that
predates the reservation file neither reads nor writes it. It cannot see another clone or an
unfetched remote branch. `Decision Id Drift` and `Spec Id Uniqueness` stay
the backstop on every per-merge `check-drift.ts`.

## The lock

`bun run quality`, `bun test:e2e:domain <dir>` and the authorised full suite all take the same lock,
`<git-common-dir>/sovrium-quality.lock` (`scripts/lib/quality-lock.ts`, taken for E2E by
`scripts/dev/e2e-run.ts`). One lock, not two, because the resource is the machine: a quality run
beside a sweep loads it as two quality runs do, and both boot test servers on the fixed helper ports
(4100/4200/4300).

- **Held**: the second run exits 1 having run nothing, naming the holder (pid, worktree, start time,
  gate).
- **`--wait`** queues, oldest waiter first: the head tries the lock every 5 s, every other waiter
  re-reads the queue every 30 s. The E2E wrapper consumes the flag; Playwright never sees it.
- **Stale**: a lock whose holder pid is dead is broken with a warning.
- **Outside the lock**: single-file and `--grep` runs, `--list`, `--help`, `--ui`, `@packaging`.

**No wait loop of your own, on anything.** A loop that waits on a process pattern can match its own
shell and never return; one that waits for a line in a file runs for days when the run it watches
ended another way, and the finished lane then looks unfinished. The ban is on
the loop, whatever it checks (a process, a log, a task's output file, a port). Wait with the tool's
own `--wait`, by running the command in the foreground, or as a background task whose completion
re-invokes you. `scripts/hooks/enforce-no-wait-loop.ts` denies a `while`/`until` loop that sleeps;
a bounded `for i in $(seq 1 N)` retry passes.

**Merges take the lock too** (2026-12-08). The holder file names a pid, a worktree and a command,
and only a gate in the integration worktree reads the tree a merge rewrites: for a gate in another
worktree the question is load, not correctness. But load is enough. The per-merge `check-drift.ts`
run beside a heavy gate is cut off and comes back UNKNOWN, and its typecheck doubles, so
`integrate:lanes merge --apply` takes the lock for the merge and its per-merge gates (minutes),
through the same acquisition as the heavy gates:

- without `--wait`, one attempt: refused when the lock is held, or when `--wait` runs are queued
  (taking a free lock would jump them);
- with `--wait`, a ticket in the same oldest-first queue. The queue is FIFO by arrival, so a merge
  and a `quality --wait` are served in the order they asked, and neither starves the other: before
  this, a merge was not in the queue at all, retried by hand, and every `--wait` waiter beat it;
- once it holds the lock, the merge re-runs its preflight (branch, no merge in progress, no
  uncommitted change), because the tree can move while it waits. Holding the lock is itself the
  re-check that no heavy gate runs on its worktree. It prints the holder once, and again only when
  the holder changes.

The only callers that can still jump the queue are branches cut before the queue existed (they know
only the `mkdir`), and anything that never takes this lock (`gates:lane`, a single-file E2E run).

**The lane slots** (2026-12-24, `scripts/lib/lane-slots.ts`). The four-lane cap is per session, so
nothing bounded the lane passes of the whole machine. At most `LANE_GATE_SLOTS` (two) now run at
once; a further one queues:

- **Same primitives, other directories.** `sovrium-gates-lane.slot-1.lock` and `.slot-2.lock` beside
  the heavy lock, and a ticket queue `sovrium-gates-lane.queue`: the atomic `mkdir`, the holder file,
  the breaking of a dead holder and the oldest-first tickets are `quality-lock.ts`'s own.
- **It queues, it never refuses.** `bun run quality` refuses without `--wait` because a person may
  prefer not to wait. A lane has nothing else to do, and a refused one re-runs by hand. The waiting
  pass prints its place and who runs, once per change, then starts by itself and measures the change
  at that moment. The wait can pass the ten minutes of a foreground call: run it as a background task.
- **A live heavy gate takes one of the two places**: a quality run beside two passes is the load that
  cuts its steps off. It never takes the last one, or a day of queued sweeps would stop every lane.
- **No deadlock.** A pass reads the heavy lock but never takes or awaits it, no heavy gate reads the
  slots, and a pass that holds a slot waits for nothing. `heavyGateArgv` still holds every step.
- **Two, and no override.** Each pass runs a unit suite and a drift run that use every core. The
  number is one constant, to change with a measurement; an environment variable would be the way
  around it. A step run by hand (`bun test:unit` whole, `check-drift.ts` whole) takes no slot: the
  rule forbids it to a lane, nothing stops it.
- **Older branches are not bound.** A lane runs the `gates-lane.ts` of its own worktree, so one cut
  before this landed takes no slot and is not counted. Nothing cheap changes that: a hook could only
  refuse it, which is the retry by hand this removes, and merging `main` in for it alone is forbidden
  below. The gap closes as those lanes end.

**One E2E run per worktree, the quality run included** (2026-12-09). The machine lock lets a
single-file run (`bun test:e2e -- <file> --grep <ID>`) go beside a `bun run quality` by design,
and until this date the quality run's Smart E2E step, which spawns Playwright itself, took no other
lock: in ONE worktree the two shared ports, `test-results/` and the database files, and the first
global teardown killed the other's servers, a red that reads as a product failure. The Smart E2E
step now takes the per-worktree E2E lock the wrapper takes (`scripts/lib/e2e-worktree-lock.ts`,
`sovrium-e2e-run.lock` in that worktree's git directory), right before it spawns Playwright, and
gives it back when Playwright exits:

- a single-file run started while the step runs is refused at once, naming the quality run;
- a quality run that reaches its E2E step while a single-file run holds the lock fails that step
  (`E2E Regression Tests`, red, naming the holder) instead of waiting or colliding. Nothing waits
  on this lock: let the single-file run end, then run quality again. The steps before E2E are not
  locked, because they boot no server.

Across worktrees nothing changes: two worktrees have two locks, and the machine lock already
serialises the heavy runs.

**An idle peer session is not a released lock.** A gate started in the background outlives its
session's turn, and a "paused" session's gate keeps running, so its lock is held until the gate's
process exits. Queue with `--wait`; never retry by hand or wait for a session to look done.

**The lock serialises runs, not moves of `main`.** Until 2026-12-19 every fast-forward was
announced and waited for each peer's explicit go, so that no session saw `main` move during its
acceptance run. Measured against the gates, only a session working IN the primary checkout can see
it: every gate a worktree runs measures from its merge base (`gates:lane`, `integrate:lanes`,
Smart E2E's `GitService.getChangedFiles`), and a move of `main` does not move a branch's merge base.
So the move is still announced (it happens once per programme now, see "Merge once" below), and a
go is awaited only from a session in the primary checkout.

## Merge once (founder ruling, 2026-12-19)

The binding lines are in the rule's "Merge once" section. The founder's reason, given on 2026-12-19:
otherwise each agent checks the work of the others again, and every programme slows down when several
branches and worktrees merge on `main` at the same time. Each landed round moves `main` under every
other programme, whose fast-forward is then refused, so it merges `main` in and gates again commits
that had already passed on their own branch. So `main` is merged in on a need, not at every move.

**The mechanisms that turned a move of `main` into re-work, and what changed:**

| Mechanism                   | Before                                                                                                                                                                                                                                 | Now                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Per-round landings          | A programme fast-forwarded `main` at each green round or wave, under a standing go                                                                                                                                                     | One landing, at the end; a wave or round closes on the integration branch                                                                                                                                                                                                                                                                                                                                                                        |
| `predict-clobber`           | Compared the primary checkout's file with the lane's: every line `main` COMMITTED after the lane's base read as a `PEER` line, exit 1, "re-apply them before committing". Every lane re-copied `main`'s new lines by hand at each move | Only a line UNCOMMITTED in the primary checkout is a peer line; a line `main` committed is counted ("the merge keeps them") and passes. The landing is a three-way merge, which keeps a line only one side added, or conflicts visibly                                                                                                                                                                                                           |
| Refused fast-forward        | `main` moved, so merge it in and "repeat steps 4 to 6", the whole quality run included                                                                                                                                                 | Merge `main` in once, with `integrate:lanes merge main --apply --wait` (it regenerates conflicted payloads and runs the per-merge gates), and re-run quality only when that merge conflicted, or brought a change to a file the programme touched or to `package.json`, `bun.lock`, `bunfig.toml` or a `tsconfig*.json`. Otherwise both sides were gated, the per-merge typecheck and whole drift run check the union, and the fast-forward goes |
| Announce and wait           | Each peer's explicit go before any fast-forward                                                                                                                                                                                        | Announced; a go only from a session in the primary checkout                                                                                                                                                                                                                                                                                                                                                                                      |
| `main` merged INTO a branch | At every move (the 2026-12-19 per-programme ruling)                                                                                                                                                                                    | Only on a need: a commit the branch depends on, or a conflict to resolve before the landing                                                                                                                                                                                                                                                                                                                                                      |

**Own diff, not inherited commits.** `gates:lane` already measured the branch's change from its
merge base, so a lane's Format and ESLint never planned a file a peer landed. The whole-tree steps
(typecheck, the whole `check-drift.ts`, Knip, the unit suite) cannot be scoped, and a red there can
be someone else's: re-run the failing step on the merge base (`git worktree add --detach <tmp>
$(git merge-base HEAD <base>)`, or ask the router which branch brought the file). A red that
reproduces there is inherited: the lane reports it, with that reproduction, and the router routes it
to the owner of the commit that brought it. The lane does not fix it, and does not merge `main` to
"pick up" a fix unless the red blocks its own work.

**The exceptions, and why only these.**

- A landing the founder orders, by name, for that task: his call, and he can see what it costs.
- `release-manager`'s cut (the `release:` commit) and the fixes it delegates during the cut: a
  release cannot wait for every open programme, and its standing go is the founder's.
- A fix for a security vulnerability, or for a red on `main` that blocks every session (a broken
  build, a gate red for everyone): landed alone, with the smallest diff, announced.

A wish to "unblock" a peer is not an exception: the peer merges the branch it needs into its own,
which needs no move of `main`. A programme too long to wait for is split into programmes that each
land once, decided before it starts, never mid-run.

**Enforcement.** Discipline. `integrate:lanes` cannot tell which lanes belong to a programme (a lane
is just a branch; nothing records the set a router launched), so a guard refusing the landing while
lanes are open would have to guess. The fast-forward of `main` is a plain `git merge --ff-only` in
the primary checkout, outside every tool. What is mechanical is the removal of the incentives:
`predict-clobber` no longer flags `main`'s commits, and every gate measures from the merge base.

## Generated payloads: the rejected alternatives (2026-11-10)

The procedure (regenerate, never hand-merge) is in the skill. Two alternatives were rejected:

- **`.gitattributes merge=ours`** on the generated files. It turns a conflict, which cannot be
  missed, into a stale file that can: whenever both sides changed the file, git keeps the
  integration branch's bytes and drops the lane's, even where the two would have merged cleanly.
  The attribute binds every merge in every clone, rebases included (where "ours" is the other
  side), and the driver exists only where someone ran `git config merge.ours.driver true`;
  elsewhere git falls back to the ordinary text merge without a word.
- **Lanes do not commit payloads.** A lane's own `check-drift.ts`, typecheck and unit tests read
  those payloads (the embedded assets are imported by code), so every lane branch would be red on
  its own, and a lane's report could no longer say it was green.

## Session-level limits (founder rulings)

They bind through the rule and the skills.

- **At most four lanes per session** (2026-11-26, was three); count the running agents before every
  launch, park the rest.
- **Never message a lane waiting on its own delegate**: any message resumes it, and it hands back
  early and incomplete.
- **Never discard a delegate's uncommitted work before its report**: ask it, or wip-commit.
- **Quality once, at the end, by the router**, after every merge.
- **`main` once, at the end** (2026-12-19): see "Merge once" above.
- **Sequence tests with other sessions** (2026-11-29): every sweep, perf run and merge via `--wait`;
  the session closest to finishing queues first.

## Enforcement

- **Mechanical**: the lock, on every branch carrying `holdMachineLock`; the per-worktree E2E lock,
  taken by the E2E wrapper and the quality run's Smart E2E step; the lane slots, on every branch
  carrying `lane-slots.ts`; `gates:lane` never plans a heavy gate; `integrate:lanes merge --apply` takes the lock (queued with `--wait`) and refuses to
  take a side on a hand-written file.
- **By discipline**: merge once (see its section), one pass per lane, and lane mode. Nothing can tell a lane from a solo agent, so nothing stops a lane
  from running `bun run quality`; it will merely queue. The brief's `GATE MODE: lane` line and the
  rule are the whole mechanism. The lane count and the messaging ban are discipline too.
