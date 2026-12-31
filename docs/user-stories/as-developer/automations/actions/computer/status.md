# Computer Action: Status

> **Feature Area**: Automations - Computer Actions
> **Decisions**: DEC-1891, DEC-1914; [ADR-115](../../../../../architecture/decisions/115-computer-action-family.md) D3 (read on request by the engine, no sampler)
> **Spec ids**: family `APP-AUTOMATION-ACTION-COMPUTER-STATUS`, numbered in row order (`-001` to `-005`), in `specs/automations/actions/computer/status.spec.ts`; DEC-1914 records the spec choices.

## Overview

`computer/status` reads the state of the machine at that moment, so a run can decide whether to go
on: wait for mains power before a long export, skip a sync when the machine is offline.

```yaml
- name: machine
  type: computer
  operator: status
- name: onlyOnPower
  type: filter
  operator: continue
  props:
    condition:
      conditions:
        - field: '{{steps.machine.power.source}}'
          operator: equals
          value: mains
    onFalse: stop
```

- No props. Output:
  `{ power: { source: mains | battery | unknown, batteryPercent: number | null }, network: { online: boolean } }`.
- A figure the operating system does not give is `unknown` or `null`, never a guess. A desktop with
  no battery answers `source: mains, batteryPercent: null`.
- Read when the step runs; nothing samples the machine in the background.
- Done by the engine, so it works without the desktop app where the family is on and the operating
  system has an adapter; otherwise `computer_unsupported` naming the system.

---

## US-AUTOMATIONS-ACTIONS-COMPUTER-STATUS: Read the machine's power and network state in a run

**As a** developer (or the AI building the app for its owner),
**I want to** know, inside a run, whether the computer is on mains power and online,
**so that** a heavy job waits for the charger and a sync does not fail for want of a network.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                           | Status |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-COMPUTER-STATUS-001 | A `status` step returns the power source, the battery level and whether the machine is online, as the operating system reports them | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-STATUS-002 | A figure the operating system does not report is `unknown` or `null`                                                                | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-STATUS-003 | A later `filter` step reads the status and stops the run when the machine is on battery                                             | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-STATUS-004 | A `status` step given any prop fails validation naming the prop                                                                     | ✅     |
| APP-AUTOMATION-ACTION-COMPUTER-STATUS-005 | On an operating system without an adapter the step fails `computer_unsupported`; with the family off, `computer_unavailable`        | ✅     |

### Implementation References

- **Precedent**: `HostResources`, read on request (`src/application/ports/services/host-resources.ts`).
- **Related**: [keepAwake](./keep-awake.md), [access and codes](./access.md).
