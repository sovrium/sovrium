# Keep My Computer Awake While the Work Runs

> **Feature Area**: Computer - Keep awake
> **Role**: Business owner
> **Decision**: DEC-1891; [ADR-115](../../../architecture/decisions/115-computer-action-family.md)
> **Developer's view**: [Keep awake](../../as-developer/automations/actions/computer/keep-awake.md)

## Context

A nightly import or a long batch of documents stops when the laptop goes to sleep. The owner should
not have to change her energy settings for it, nor leave the machine awake all night for nothing.

---

## US-COMPUTER-STAY-AWAKE: Keep my computer awake only while my app is working

**As a** business owner,
**I want to** my computer to stay awake while a long job of my app runs, and sleep normally afterwards,
**so that** the job finishes and my battery is not drained for nothing.

**Status**: `[ ]` Not Started

### Acceptance Criteria

| Spec ID | Criterion                                                                                                                                                                                   | Status |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| —       | GIVEN the person asks "don't let my computer sleep while the night import runs", WHEN the assistant has made the change, THEN the import keeps the computer awake from its start to its end | [ ]    |
| —       | GIVEN the import has ended, successfully or not, WHEN the computer is left alone, THEN it goes to sleep as usual                                                                            | [ ]    |
| —       | GIVEN a job that has kept the computer awake for four hours in all, WHEN that limit is reached, THEN the computer may sleep again, and the app's activity says so                           | [ ]    |
| —       | GIVEN a job waiting for someone's approval, WHEN it waits, THEN it does not keep the computer awake                                                                                         | [ ]    |
| —       | GIVEN that approval given, WHEN the job carries on, THEN it keeps the computer awake again until it ends, without the person asking twice                                                   | [ ]    |
| —       | GIVEN the computer is kept awake, WHEN the person closes the lid or chooses Sleep, THEN the computer sleeps                                                                                 | [ ]    |

### Implementation References

- **Related**: `US-AUTOMATIONS-ACTIONS-COMPUTER-KEEP-AWAKE`.
