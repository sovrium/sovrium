# Diagnosing E2E failures

> Generated from [`.claude/skills/diagnosing-e2e-failures/SKILL.md`](../../../.claude/skills/diagnosing-e2e-failures/SKILL.md) by `bun run build:agent-instructions`. Do not edit this copy: change the source, then run that command.
>
> **When**: An E2E test is red or flaky, before you change anything.
>
> A hook runs in Claude Code only: [guards](../guards.md) gives the command that checks the same thing.
>
> An agent named here is a role: its prompt is `.claude/agents/<name>.md`. Without subagents, play one role at a time.

Target: a spec file under `specs/`, and optionally one test id or title: the one your brief or the
failing run names.

A red spec is a claim that something is wrong. This playbook turns it into an attribution with
evidence and an owner, **before** anyone edits `src/`, the spec or the harness. It is used by
whoever meets the red: the implementer making a RED spec GREEN, the surface pilot re-verifying a
loop, the release manager triaging a run, a human. It decides nothing about what the product
should do: that stays with the spec and its owner.

Supporting files, read when the step says so:

- [`references/triage-questions.md`](../../../.claude/skills/diagnosing-e2e-failures/references/triage-questions.md): the question list per
  failure type, DEBUG and trace reading, the solution categories, the fix plan per category, and
  the templates for the written attribution and each hand-off.
- [`references/gotchas.md`](../../../.claude/skills/diagnosing-e2e-failures/references/gotchas.md): a symptom-to-first-suspect table. **Read the
  table before forming a theory.**
- Four area files of known traps, grouped by symptom, each entry stating its lesson in full: search
  one by the words of your failure (`grep -n -i '<word>' <file>`):
  [`references/gotchas-spec-harness.md`](../../../.claude/skills/diagnosing-e2e-failures/references/gotchas-spec-harness.md) (boots, folding,
  ports, caching), [`references/gotchas-data-auth.md`](../../../.claude/skills/diagnosing-e2e-failures/references/gotchas-data-auth.md) (records,
  dialects, languages, auth),
  [`references/gotchas-islands-components.md`](../../../.claude/skills/diagnosing-e2e-failures/references/gotchas-islands-components.md) (the
  browser runtime, islands, components, boards),
  [`references/gotchas-effect-build.md`](../../../.claude/skills/diagnosing-e2e-failures/references/gotchas-effect-build.md) (Effect, CSS,
  generated assets, the binary).

## Checks that bind while you diagnose

These come from standing rules (`.claude/rules/e2e-scope.md`, `CLAUDE.md`). The playbook restates
them where they apply; it does not relax them.

- **Run files, not directories.** `bun test:e2e -- <spec file> --grep <ID>` while you iterate.
  A directory is a sweep: `bun test:e2e:domain <dir> --wait`, and only when this procedure says
  so. Never the whole suite, never `--grep @spec` across files, never Playwright called directly
  to run tests, never `SOVRIUM_FULL_REGRESSION=1`.
- **Do not edit `src/` while a run is booting servers.** Every later boot in that run fails, and
  you will diagnose your own edit.
- **One E2E run per worktree at a time.** Two concurrent runs in one tree reclaim each other's
  island build and produce false reds.
- **Kill only the PID you started.** Record it when you launch a helper by hand
  (`<cmd> & echo $! > <scratchpad>/helper.pid`) and kill that PID; a `ps` or `pgrep` pattern
  kill reaches a peer's server. Never wait with a loop that sleeps and checks, on a
  process or a file: `--wait` is the only waiting primitive.
- **A control or scratch worktree is detached and yours.** Never check out another commit in
  the tree you are working in, and back up a file to the scratchpad (then confirm the copy exists)
  before any revert used as a positive control.

## The method

### 1. Reproduce at HEAD

A failure handed to you (a report, a CI log, a sweep summary, an issue) is a claim about some
tree, not necessarily this one. Re-run it first, before reading a diff image or `git log`:

```bash
bun test:e2e -- <spec file> --grep <ID>
```

Record the verdict and the run count. Then run the **whole file** once: a spec that passes alone
but whose neighbours are red, or the reverse, is information. If a RED spec is about to be
implemented, also grep across `specs/` for the literal it drops or renames: a newer spec
sometimes reverses what an older GREEN spec pins.

If it passes at HEAD, say so and stop unless the report was from a sweep or CI: then go to
step 3 with "passes alone" as your first data point.

### 2. Read the spec, then classify the failure

Read the GIVEN/WHEN/THEN, the failing step, and **which boot that step runs under**
(`startServerWithSchema` calls, `freshDatabase`, a re-boot onto another dialect or seed). Many
"impossible" reds are an assertion that is true for one of two reachable datasets.

Classify the first error by type (assertion, selector, timeout, HTTP, runtime, database) and
work the questions for that type in `references/triage-questions.md` §1–2. Then read the
symptom table in `references/gotchas.md`, and grep the area file that matches.

When the server is involved (any HTTP status you did not expect, a crash, an auth refusal):

```bash
DEBUG=sovrium:server bun test:e2e -- <spec file> --grep <ID>
```

Tally the response statuses in `[SERVER:ERR]`/`[SERVER:OUT]` rather than reading the assertion
message. For a browser-side mystery, `--trace on` (local runs do not retry, so no trace is kept
otherwise).

### 3. Attribute it

Decide which of these it is. Each has evidence that separates it from the others; quote that
evidence, not the story.

| Cause                    | Evidence that points to it                                                                                                                         | Who fixes it                                                      |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| **Product bug or gap**   | Red alone, every run, on both dialects where relevant; the server log or the DOM shows the engine answering wrongly or not at all                 | `spec-implementer`                                                |
| **Wrong spec**           | The assertion contradicts GREEN specs asserting the same behaviour, the user story, or another spec in the file; or it asks a door the engine no longer answers by | `product-specs-architect` (see the correction rule below)         |
| **Race in the spec**     | Passes alone every time; fails in a sweep on the **same** step; the step reads once after an async move, or waits a fixed few hundred ms           | `product-specs-architect` (the spec), unless the engine should expose a settled state |
| **Harness cause**        | The failure is in or caused by `specs/fixtures/**`, `specs/fixtures.ts`, `specs/global-*.ts`, `playwright.config.ts`, ports, shared Mailpit or Postgres, the CI runner or workflow | `repo-toolchain-architect`                                        |
| **Load**                 | Passes alone (at least 3 runs); fails in a batch on **different** tests each time; the base commit fails the same slice the same way              | nobody: report it as load, with the runs                          |
| **Base-state drift**     | The same red reproduces on the base commit (a control worktree, step 4), with your change absent                                                  | the owner of the code that is red there; report it as pre-existing |
| **Environment-only**     | Only on CI, only on Linux, or only against the compiled binary; reproduced by matching that environment                                           | depends on the mechanism: often the spec or the harness           |
| **Your change**          | Green on the base, red with your diff, deterministic                                                                                              | you (step 5)                                                      |

**The correction rule for a spec.** An implementer may correct an assertion only when 2–3 GREEN
specs show the established pattern and the failing one contradicts them (wrong field name, wrong
envelope, `toBeVisible()` on a `<head>` element). Never the GIVEN/WHEN/THEN, never the expected
outcome, never an endpoint path. Anything else goes to `product-specs-architect` with the
evidence: an assertion the engine no longer answers is reported, not rewritten.

**Epistemics.** Two failures are not a proof, and a satisfying mechanism is exactly when to
distrust a two-sample conclusion. Before writing "cannot", "always" or "root cause", have a
mechanism **and** a failure that survives repetition alone (≥3 runs) and in the batch that failed
(≥2 runs). Otherwise write "reproduced twice, mechanism unclear" or "most likely cause". A
one-run "fix" of a load-dependent red proves nothing: re-run the original failing condition.

### 4. Gather the evidence that separates the causes

Cheapest first; stop when the cause is settled.

1. **Repeat alone**: `bun test:e2e -- <spec file> --grep <ID> --repeat-each=5`. Green here rules
   out a deterministic break, nothing more.
2. **The smallest slice that reproduces.** The spec's own directory as a domain sweep,
   `bun test:e2e:domain <dir> --wait`. A failure
   recurring on the same test across sweeps is evidence against load.
3. **A control worktree on the base commit**, same machine, same command, only the diff differs:

   ```bash
   git -C <your worktree> worktree add --detach <scratchpad>/ctrl <base commit>
   cd <scratchpad>/ctrl && bun install --frozen-lockfile
   # give it its own ports (a gitignored .env.local), then the same command as in 1 or 2
   git -C <your worktree> worktree remove --force <scratchpad>/ctrl   # when done
   ```

   The base is `git merge-base HEAD main` for a branch, or the previous release tag for a release
   red. The same red there means base-state drift or ambient load, not your change.
4. **Abort-once probes** for a "not found / never appeared" flake that will not reproduce:
   temporarily make one request fail once and compare the signature:

   ```ts
   let n = 0
   await page.route(/\/island-entry\//, (r) => (n++ === 0 ? r.abort('connectionreset') : r.continue()))
   ```

   A failed island entry leaves nothing mounted ("element(s) not found"); a failed island chunk
   recovers through the stale-chunk reload; a failed record read leaves an empty form ("Received:
   ''"). Report the matching probe as the most likely cause. Never commit a probe.
5. **Stress** to surface a rare race: `--repeat-each=30 --workers=10` on the single file, with
   CPU load you started yourself and stop by PID.
6. **Match the environment** for a CI-only or Linux-only red: the CI runner denies most egress
   (external iframes, CDNs and images never load, so `waitUntil: 'load'` never fires); Linux
   behaviour is reproduced in a container (the "Red only on Linux" entry of `references/gotchas-spec-harness.md`);
   a binary-only red needs the compiled binary (`bun run build:binary`, then the spec through the
   packaging tier).

### 5. When your change turned other specs red

After your target spec passes, other files may fail. Classify the run:

- `target_only`: only your spec fails. Keep iterating on it.
- `regression_only`: your spec passes, others fail. Your change broke them.
- `mixed`: both. Fix the target's cause first, then re-check the others.

List what you changed against the base (multi-commit and uncommitted work included):

```bash
git diff --name-only "$(git merge-base HEAD main)"
```

Re-run each newly red spec alone, then on the control worktree (step 4.3), to separate your
regressions from pre-existing reds. Shapes that recur:

- **A catch-all made greedy**: a fallback schema (`type: Schema.String`) now accepts values a
  specific member should have rejected. Exclude the known members explicitly.
- **A validation removed or weakened** that another spec relies on (a `minItems(1)` dropped for a
  new case). Keep it for the existing cases; add the new case beside it.
- **A changed signature or return shape** (`string` becoming `string | undefined`, a renamed
  field in an envelope). Keep it compatible or update every reader.
- **A rule change that older guards pin**: a new read rule (masking, a zone, a permission door)
  turns an older GREEN spec in the same file red. That is a spec contradiction: route it.

Fix the implementation, never the other spec. Then re-run the target, each fixed spec, and the
touched domains' sweeps.

### 6. Write it down and hand it off

Post the attribution (template in `references/triage-questions.md` §6) before changing any file:
the run counts behind each claim, the category, the owner, the fix plan. Then:

- **Product bug or your change**: fix it (the implementer), or route it to `spec-implementer`.
- **Wrong spec, race in the spec, missing schema, docs now false**: the spec escalation template,
  to `product-specs-architect`. A missing schema stops implementation outright.
- **Harness cause**: the harness template, to `repo-toolchain-architect`. Do not edit
  `specs/fixtures/**` or `playwright.config.ts` yourself.
- **Load or base-state drift**: report it as such, with the runs that show it. Do not "fix" a red
  that passes alone and fails identically on the base.
- **Unclear after this procedure**: the escalation template, with what is established and one
  question. After three failed fix attempts on the same red, start again from step 1: the
  attribution is probably wrong.

## Output

The attribution block, then one line: `<spec>:<ID> — <cause> — <owner> — <evidence in one
clause>`. When several specs were triaged, one such line each, grouped by owner.
