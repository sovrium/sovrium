# What the Approval Card Says

> **Feature Area**: App changes - what the person reads before allowing a change
> **Role**: Business owner
> **E2E Specs**: `specs/ai/edit-operations-card.spec.ts`
> **Decisions**: DEC-2002 in [decisions.md](../../decisions.md)
> **Companion Stories**: [records never open to more people without me](edit-operations-consent.md) (`US-AI-EDIT-OPERATIONS-CONSENT`, when a change asks)

## Context

A whole file that changes what runs by itself asks the person first. The person decides on what the
card says, so the card says where anything goes, and claims that nothing leaves only when that is so.

---

## US-AI-EDIT-OPERATIONS-CARD: The card says what leaves my app, and where it goes

**As a** business owner,
**I want to** read, before I allow a change, what it would send outside my app and to whom,
**so that** I decide on what the change does, not on how it was described to me.

**Status**: `[x]` Complete

- **A message with fixed words is named too.** An email, a text or a web request that carries no
  record is on the card with its address, its number or its host.
- **"Nothing it does was found to leave the app." is said of the whole app.** It appears only when no
  automation, no reusable action and no webhook of the app can send, whether the change touches it or
  not, since a record one automation writes may start another. A step the card cannot read as staying
  inside takes the sentence off; the card then names what changed and says nothing of it.

### Acceptance Criteria

| Spec ID                | Criterion                                                                                                                                                                                                                                                                                       | Status |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-OP-236             | GIVEN an automation sending the same email, text or web request at each new invoice, WHEN an AI tool writes a whole file adding it, THEN the write is held, saying what is sent and naming where it goes                                                                                        | ✅     |
| CLI-OP-237             | GIVEN an automation that only marks each new invoice, one with a step the card cannot read, and an app with a webhook, WHEN an AI tool writes a whole file adding such an automation, THEN each is held, and the card says that nothing leaves the app only where nothing the app runs can send | ✅     |
| CLI-OP-CARD-REGRESSION | The card names what leaves the app, and says that nothing does only when nothing can                                                                                                                                                                                                            | ✅     |

### Implementation References

- What the card finds: `src/domain/models/app/automations/fixed-sending-service.ts` and
  `src/cli/commands/mcp-config-write-hold.ts`; its words, `src/cli/commands/mcp-config-write-hold-words.ts`.
