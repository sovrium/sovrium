# Parallel lanes share the heavy gates

Code first, gate once at the end; the router alone runs the heavy gates, once, on an integration
branch. Long form: `docs/architecture/parallel-gates.md`.

## The contract

- **Lane mode** is the literal line `GATE MODE: lane` in the brief. **While coding**, run only what
  you are working on: `bun test:e2e -- <file> --grep <ID>`, `bun test:unit <pattern>`. No
  `gates:lane`, whole `test:unit` or whole `check-drift.ts` between edits.
- **Once, when the code is finished**: `bun run gates:lane` in the background (at most two
  machine-wide; it queues and starts by itself: start no other), plus, for a change
  `e2e-scope.md`'s perf row names, `bun run perf:check --counts --shape <name> --wait`. After a red,
  fix it and re-run only what was red (the pass prints it). Never `bun run quality` or
  `bun test:e2e:domain`.
- A red that looks like load (a drift check reported **UNKNOWN**, a unit timeout): note it, re-run it
  alone once, at the end. UNKNOWN is never green, even on exit 0; still UNKNOWN, report it.
- The report ends with `TOUCHED DOMAINS: <specs/ dirs>` or `none` (`bun test:e2e:domain --suggest`).
- DEC, ADR and spec ids come from `bun run ids:next`, never "my branch's highest plus one".
- No marker means solo mode: the same, with `bun run quality --wait` and the domain sweeps, once.

## Routers

- Brief lanes with the `briefing-a-lane` skill, merge them with `integrate-lanes`
  (`bun run integrate:lanes`); invoke each before its first use.
- At most **4** lanes per session: count running agents before each launch.
- Never message a lane waiting on its own delegate: any message resumes it and it hands back early.
- Never discard a delegate's uncommitted work before its report (ask it, or wip-commit).

## Merge once

- A task, plan or programme of lanes reaches `main` **once**, at its end, when all of its work is
  done and gated: no per-lane, per-round or per-wave merge, no standing go.
- Mid-run, a lane merges into the programme's integration branch, or stays on its own branch.
  Merge `main` INTO a branch only on a real need (a commit you depend on, a conflict to resolve
  before the landing), never because `main` moved.
- Gate your own diff, from its merge base (`gates:lane` measures it that way). A red that
  reproduces at the merge base is inherited: report it, do not fix it.
- Only exceptions: a landing the maintainer orders by name; `release-manager`'s cut and the fixes it
  delegates then; a security fix, or the fix of a `main` red that blocks every session,
  landed alone.

## One lock, and how to wait

`bun run quality`, `bun test:e2e:domain`, the full suite and `integrate:lanes merge --apply` share
one machine lock (`scripts/lib/quality-lock.ts`). Lock and 4-lane cap are the maintainer's: a
contributor's clone skips the lock. Held: exit 1, naming the holder; `--wait` queues, oldest first. Sweeps, perf runs and merges take `--wait`; never retry by hand. It serialises
runs, not moves of `main`: announce the move; wait for a go only from a session working in the
primary checkout.

**Never write a loop that sleeps and checks**, on anything: a process, a log or output file, a port
(`until … sleep`, `while … sleep`; a hook denies it): it can run for days. Wait with a tool's
`--wait`, in the foreground, or as a background task whose completion re-invokes you.
