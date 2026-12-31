# Wall-Clock Assertions in Unit Tests

A unit test that asserts "this took under 10 ms" measures the machine as much as the code. The
unit suite runs on machines shared with two to four other agents' gates, so such a test passes
alone and fails under load, and a red `Unit Tests` step stops `bun run quality` before the steps
after it run. Two such reds (`under 10 ms` measured at 16.5 ms and 52.8 ms, both green alone) cost
a whole repeat of a 14-minute router run.

**The rule: no unit test asserts an absolute wall-time bound under 1,000 ms** (the one carve-out
is an opt-in bench the suite never runs, [below](#opt-in-benches-the-one-place-a-sub-second-figure-is-asserted)). A test that guards
how fast something is asserts, in this order of preference:

| Class                                                                                                    | Assert                                                                                                                                                                                      | Example                                                                      |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| **(a) a refusal or an early exit** ("refused before the work", "cut from its first window")              | the deterministic outcome: the refusal and its kind, nothing applied, the input untouched, the count of results                                                                             | a batch over the work ceiling returns the refusal and the sheet is unchanged |
| **(a) a complexity class** (linear, not quadratic; no regex backtracking), when the code exposes a count | the count the code computes: steps charged, iterations, cells visited                                                                                                                       | the evaluator's own step counter                                             |
| **(a) a complexity class, when only time can tell it apart**                                             | a **separation budget**: an input sized so the defect would take over ten seconds while the correct code takes a few milliseconds, the fastest of up to three runs, bounded at **1,000 ms** | `src/domain/kernel/url/published-origin.test.ts` (`LINEAR_BUDGET_MS`)        |
| **(a) a retry, a backoff, a sleep that must not happen**                                                 | a `TestClock` (`effect/testing`): nothing advances time, so a scheduled sleep never ends and the run never settles; settling at all proves no sleep was scheduled                           | `scripts/lib/effect/file-system-service.test.ts` (`WITHOUT being retried`)   |
| **(b) a product contract** that states a figure ("aborts within N seconds", "parses in one second")      | the contract's own figure, never tighter, and only when it is at least 1,000 ms; the comment says which contract in words                                                                   | an abort that must not wait for a 120 s conversion timeout, bounded at 10 s  |
| **(c) incidental timing**                                                                                | nothing: delete the assertion                                                                                                                                                               |                                                                              |

## Why a separation budget and not a ratio

The obvious alternative, timing the same work at two input sizes and asserting the larger takes
less than k times the smaller, was tried and failed under load in this tree. Its denominator is a
fraction of a millisecond, and one scheduler stall doubles it. A separation budget puts the two
complexity classes four orders of magnitude apart instead: the linear scan in
`published-origin.test.ts` took about 5 ms at a load average above 90 while the regex it replaced
took about 95 s, so a one-second budget leaves the correct code two hundred times its loaded cost
and still sits far below what the defect needs on any machine. The recipe:

1. Pick the input size from the defect, not from the fix: large enough that the bad shape would
   take more than ten seconds. Write the estimate and the measured cost of the correct code in a
   comment, because that separation is what the test rests on.
2. Keep the correct path cheap at that size (a few milliseconds alone); the suite must not get
   slower to make a test stable.
3. Time the fastest of up to three runs, stopping at the first run within the budget (code that
   met it once is not the defect) or the first past ten times it (no load explains that).
4. Bound it with a literal or a same-file `const` of at least 1,000, so the gate below can read it.

A looser number alone is never the fix. Raising `10` to `1000` without resizing the input keeps a
test that no longer tells the defect apart from the fix.

## Opt-in benches: the one place a sub-second figure is asserted

A contract can rule a time bound under one second (a recalculation "under 50 ms"). The gating
tests still assert what the code computes; the figure itself lives in an **opt-in bench**, which
is the only place a sub-second bound may be asserted. A file is an opt-in bench when both hold:

- it is named `<name>-bench.test.ts` (or `.tsx`), beside the code it measures;
- every top-level `describe`/`test`/`it` in it is `<fn>.skipIf(!FLAG)(…)`, where `FLAG` is read
  from the environment and off by default, written as
  `const BENCH = Boolean(process.env['RUN_<NAME>_BENCH'])` or inline.

The unit suite and every gate skip such a file, so the reason for the rule (a red under a loaded
machine) cannot reach it. It is run by hand, on a quiet machine, with
`RUN_<NAME>_BENCH=1 bun test <file>`, and its header says what it measures and how it warms and
times each case. A red there is a reading to investigate, never a gate. The example is
`src/domain/models/app/tables/fields/field-types/advanced/sheet-formula-bench.test.ts`.

## Enforcement

`Unit Wall-Clock Bounds` (`scripts/drift/check-unit-wall-clock-bounds.ts`, skip flag
`--skip-unit-wall-clock`, in the Global Drift Check) reads every `*.test.ts`/`*.test.tsx` under
`src/` and `scripts/` off the parsed file, finds each `toBeLessThan`/`toBeLessThanOrEqual` whose
subject is a duration (a clock read, a variable computed from one, the result of a same-file timer
helper), evaluates the bound in milliseconds, and counts every bound under 1,000 ms, or one it
cannot evaluate, as a finding. It is a per-file ratchet against
`scripts/baselines/unit-wall-clock-bounds.json`: a file whose count rises fails, a fall is slack,
and `--update-baseline` only ever lowers it. `--list` prints every wall-clock assertion with its
bound. Read the current counts off the gate's census line, never off this page.

An opt-in bench (previous section) is exempt: its assertions are not counted, and the census line
and `--list` name each exempt file with its flag. A file named `*-bench.test.ts` whose tests are
not all behind an environment flag fails the gate, so the name alone never exempts a test the
suite runs. A gated file under any other name gets no exemption.

Not covered, and printed as such: a duration compared through another matcher
(`expect(a < b).toBe(true)`), a clock read in a helper module outside the test file, and E2E specs
(Playwright carries its own timeouts).

A test's own **timeout** (the third argument of `test()`) is not an assertion and is not covered:
a test that walks the real tree takes `REAL_TREE_TEST_TIMEOUT_MS`
(`scripts/lib/real-tree-test-budget.ts`), a hang catcher rather than a performance bound.

## Reading a red under load

A unit red that passes when its file is re-run alone (`bun test <file>`) is load, not a finding
(`.claude/rules/parallel-gates.md`). When that red is a wall-clock bound, the fix is this page's
conversion, never a retry.
