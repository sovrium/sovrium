# Explain a Refusal

> **Feature Area**: Desktop - Refusals
> **Role**: Business owner
> **Decision**: DEC-1856, DEC-1882; [ADR-092](../../../architecture/decisions/092-desktop-ai-chat-editor.md)

## Context

Some requests cannot be made: the engine refuses an invalid change, a request needs something Sovrium
does not do, or it would need the whole-file escape hatch the assistant does not use by default
(automation code steps, unusual database views, custom component trees). The person deserves a plain
answer and a next step, never a guess and never a silent failure.

---

## US-DESKTOP-EXPLAIN-REFUSAL: Understand why a change was not made, and what I can do instead

**As a** business owner,
**I want to** be told plainly when the assistant cannot make a change, why, and what I can do instead,
**so that** I am never left with a broken app or a change I believe was made.

**Status**: `[ ]` Not Started

### Acceptance Criteria

| Spec ID | Criterion                                                                                                                                                                      | Status |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| —       | GIVEN a change the engine refuses, WHEN the assistant has retried within its limit, THEN it stops, leaves the app as it was, and explains the reason in one business sentence  | [ ]    |
| —       | GIVEN a refusal, WHEN it is explained, THEN the reply offers at least one thing the person can do next (a nearby change Sovrium can make, or a question that would unblock it) | [ ]    |
| —       | GIVEN a request Sovrium cannot do at all, WHEN the person asks, THEN the assistant says so plainly instead of making an approximate change                                     | [ ]    |
| —       | GIVEN any refusal, WHEN the person reads the reply, THEN it names no engine error code, file path or option name                                                               | [ ]    |
| —       | GIVEN a refusal, WHEN the conversation continues, THEN the app on the right is unchanged and still validates                                                                   | [ ]    |

### Implementation References

- **In the code**: the engine's validation findings returned by the config MCP write (`src/cli/commands/mcp-config-write.ts`).
- **Related**: `US-DESKTOP-EDIT-LIVE`.
