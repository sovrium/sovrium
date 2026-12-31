# Action Type: Automation

> **Feature Area**: Automations - Automation Call Action
> **Schema**: `src/domain/models/app/automations/actions/automation/index.ts`

## Overview

The automation call action enables composing workflows by invoking another automation by name. The called automation receives input data via the `inputData` mapping, which supports template variable substitution. This promotes reuse of common workflows and keeps individual automations focused on single responsibilities.

## Operators

| Operator | Description                                       | User Story             |
| -------- | ------------------------------------------------- | ---------------------- |
| `call`   | Invoke another named automation as a sub-workflow | [call.md](call.md)     |
| `return` | Send output data back to the calling automation   | [return.md](return.md) |

## Implementation References

- **Schema (call)**: `src/domain/models/app/automations/actions/automation/call.ts`
- **Schema (return)**: `src/domain/models/app/automations/actions/automation/return.ts`
- **Index**: `src/domain/models/app/automations/actions/automation/index.ts`
