# Computer Action: Keep Awake

> **Feature Area**: Automations - Computer Actions
> **Decisions**: DEC-1891, DEC-1897; [ADR-115](../../../../../architecture/decisions/115-computer-action-family.md) D1 (the cap), D3 (the engine holds it, tied to its own life)
> **Business owner's view**: [Keep my computer awake while the work runs](../../../../as-business-owner/computer/stay-awake.md)
> **Spec ids**: family `APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE`, numbered in row order (`-001` to `-014`).

## Overview

A long run on a laptop (a nightly import, a batch of documents, a slow export) stops halfway when
the machine goes to sleep. `computer/keepAwake` keeps the machine from sleeping **from that step
until the run ends**. It takes no props: a weak model cannot get it wrong.

```yaml
- name: stayAwake
  type: computer
  operator: keepAwake
```

- The hold ends when the run ends, whatever its outcome.
- A run that **waits** (an approval, a `delay` of any length, a pause for a person) releases the
  hold while it waits: waiting is not working. **When the run resumes, the hold is taken again**
  before its next step, without a second `keepAwake` step, so `keepAwake`, an approval, then a long
  export keeps the machine awake through the export.
- `SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS` (4 hours by default) caps the **time held, in total** over
  the run: an approval that waits three days spends none of it, and a run that alternates working
  and waiting cannot hold for ever. Reaching it releases the hold for good for that run, records it
  on the run, and the run carries on.
- **Inside a loop or a path**, a wait releases the hold only when it parks the run (a `delay`
  longer than a minute, or an approval). A shorter pause there, such as spacing out a batch, keeps
  the hold and counts toward the cap: it is part of the batch's work, and releasing for it would let
  the machine fall asleep mid-batch.
- **The cap is counted within one run of the engine.** A run resumed after the engine restarted
  takes its hold again with the whole cap ahead of it: what it held before the restart is not
  carried over. A restart is the person's (quitting and reopening the app) or a crash, so the time a
  run can hold stays bounded by the cap times the restarts it lives through.
- It keeps the machine from sleeping on its own; it does not keep the screen on and does not stop
  the person from putting the machine to sleep or closing the lid.
- The hold belongs to the engine: if the engine stops or crashes, the hold goes with it.
- A second `keepAwake` step in the same run changes nothing. Output: `{ heldUntil }`, the time the
  cap would release it.
- Done by the engine, so it works without the desktop app where the family is on and the operating
  system has an adapter (otherwise `computer_unsupported` naming the system).

---

## US-AUTOMATIONS-ACTIONS-COMPUTER-KEEP-AWAKE: Keep the machine awake while a run works

**As a** developer (or the AI building the app for its owner),
**I want to** keep the owner's computer awake for as long as one run needs it, and no longer,
**so that** a long job finishes on a laptop without the owner changing her energy settings.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                                                                                                        | Status |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-001 | A `keepAwake` step starts one hold on the machine's sleep, and the hold is released when the run succeeds                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-002 | The hold is released when the run fails at a later step                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-003 | A run still working at `SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS` has its hold released, its record says the cap (`SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS`) released it, and the run carries on to its end | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-004 | The cap counts the time held in total: the time a run spends waiting does not count, and the stretches it holds before and after a wait add up to the cap at most                                | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-005 | A run that reaches an approval or a `delay` releases its hold while it waits                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-006 | When a run that held resumes after a wait, the hold is taken again before its next step, without a second `keepAwake` step                                                                       | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-007 | A second `keepAwake` step in the same run starts no second hold                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-008 | Two runs holding at once each release their own hold when they end, and the machine may sleep only after both have                                                                               | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-009 | When the engine stops while a run holds, the hold is gone with it                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-010 | A `keepAwake` step given any prop fails validation naming the prop                                                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-011 | `SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS` set to something other than a positive whole number refuses to start, naming the variable                                                                   | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-012 | On an operating system without an adapter, the step fails `computer_unsupported` naming the system, and the run's later steps still run if it allows failure                                     | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-013 | With the family off, the step fails `computer_unavailable`                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-KEEP-AWAKE-014 | Inside a loop, a pause of a minute or less keeps the hold through to the run's end, and a wait that parks the run releases the hold while the run waits                                          | ✅     |

### Implementation References

- **Measured**: macOS `caffeinate -i -t <cap> -w <engine pid>` (ADR-115 M1).
- **Harness**: the engine-executed operations are recorded through the test seam of ADR-115 D8; no spec sleeps a real machine. A crash (no shutdown hook) is covered by the macOS adapter's own unit test of `caffeinate -w <engine pid>`, not by an E2E spec.
- **Related**: [access and codes](./access.md), [status](./status.md) (start only on mains power).
