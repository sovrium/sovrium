# Cross-Cutting AI Memory Configuration

> **Feature Area**: AI - Memory - Cross-Cutting
> **API Schema**: `src/domain/models/api/ai/conversations.ts`
> **E2E Specs**: `specs/ai/memory/cross-cutting.spec.ts`

---

## US-AI-MEMORY-CROSS-001: Memory Configuration

**As a** developer,
**I want to** have AI conversation history automatically stored and managed,
**so that** chat sessions maintain context across interactions.

### Configuration

Memory is NOT a separate feature that needs to be explicitly enabled — it is
automatically active when AI is configured. There is no `memory: enabled` flag
in the app schema; the framework treats persisted conversation history as a
side-effect of `AI_PROVIDER` being set. Retention policies control how long
conversations are kept.

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                  | Status |
| ----------------------- | ------------------------------------------------------------------------------------------ | ------ |
| APP-AI-MEMORY-CROSS-001 | Memory is automatically active when `AI_PROVIDER` is configured                            | ✅     |
| APP-AI-MEMORY-CROSS-002 | Memory tables live in the dedicated `system` PostgreSQL schema (isolated from user tables) | ✅     |
| APP-AI-MEMORY-CROSS-003 | Memory is scoped per-user: one user cannot read or list another user's conversations       | ✅     |

## Relationship to Sibling Specs

This story asserts AI memory behavior at the **cross-feature contract level**. Some acceptance criteria below intentionally overlap with feature-specific sibling stories — this duplication is **architectural redundancy**, not a cleanup target.

| Cross-cutting AC          | Sibling AC                       | Sibling file              | Distinction                                                                                                                                                                        |
| ------------------------- | -------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP-AI-MEMORY-CROSS-001` | `APP-AI-MEMORY-001`              | `conversation-history.md` | CROSS asserts the activation contract holds at the platform boundary regardless of conversation details; sibling asserts the same outcome via a concrete chat-persistence scenario |
| `APP-AI-MEMORY-CROSS-003` | `APP-AI-MEMORY-004`              | `conversation-history.md` | CROSS asserts per-user isolation as a system-wide invariant across all memory surfaces; sibling asserts it in a conversation-list filter scenario                                  |
| `APP-AI-MEMORY-CROSS-003` | `APP-AI-MEMORY-FACTS-MEMORY-004` | `facts-memory.md`         | CROSS asserts per-user isolation extends to every memory subtype (conversations + facts); sibling asserts it specifically for the facts-recall pipeline within one namespace       |

`APP-AI-MEMORY-CROSS-002` (memory tables isolated in the `system` PostgreSQL schema) is **purely cross-cutting** — it has no feature-level analog because schema placement is a platform infrastructure concern, not a user-facing memory behavior.

**Test-ID prefix convention**: `APP-AI-MEMORY-CROSS-NNN` (cross-cutting) vs `APP-AI-MEMORY-NNN` and `APP-AI-MEMORY-FACTS-MEMORY-NNN` (feature-level). The `-CROSS-` infix is the canonical marker.

**Both must pass; do not de-duplicate.** When refactoring removes the appearance of redundancy, treat it as a regression: the cross-cutting test catches contract drift at the platform boundary (memory subsystem activation, schema isolation, multi-tenant scoping invariants); the feature test catches behavioral drift within a single memory surface (conversation list, facts recall). They fail under different conditions.

### Implementation References

- **API Schema**: `src/domain/models/api/ai/conversations.ts`
- **Storage**: `src/infrastructure/database/drizzle/schema/ai.ts` (`aiConversations`, `aiMessages` in `systemSchema`)

---

## Regression Tests

| Spec ID                          | Workflow                                      | Status |
| -------------------------------- | --------------------------------------------- | ------ |
| `APP-AI-MEMORY-CROSS-REGRESSION` | Cross-cutting memory configuration end-to-end | `[x]`  |
