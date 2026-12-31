# I Choose and Change My AI

> **Feature Area**: Desktop - Journeys
> **Role**: Business owner
> **Decision**: DEC-1921, DEC-1926; [ADR-092](../../../../architecture/decisions/092-desktop-ai-chat-editor.md)
> **Surfaces crossed**: `US-DESKTOP-SETTINGS`, `US-DESKTOP-CHOOSE-PROVIDER`, `US-DESKTOP-DOWNLOAD-MODEL`, `US-DESKTOP-CONNECT-AI-CLIENT`

## Context

The AI is chosen once, for every app, and the key is entered once. After the first app, the person
may move to another account, to the AI on their computer, or to an AI tool they already use. They
may also want Sovrium in another language than their computer's.

---

## US-DESKTOP-JOURNEYS-MY-AI: Change the AI and the language after the first app

**As a** business owner already working in Sovrium,
**I want to** change the AI my apps use, or the language, from Settings,
**so that** I can use the AI I trust and read Sovrium in my language.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                 | Status |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-JOURNEYS-MY-AI-001 | GIVEN the person's own account in use, WHEN they change to another account in Settings, THEN Settings names the new AI as soon as it is kept, and the old one no more                                                                     | ✅     |
| APP-DESKTOP-JOURNEYS-MY-AI-002 | GIVEN the person's own account in use, WHEN they choose the AI on this computer in Settings, THEN its download starts, the chat says it waits for it and sends nothing, and once it is ready the next request can be sent                 | ✅     |
| APP-DESKTOP-JOURNEYS-MY-AI-003 | GIVEN an AI tool installed on this computer, WHEN the person chooses "Use your own AI tool" in Settings, THEN the tool is listed by name, and connecting it asks a confirmation naming every app it will reach before anything is written | ⏳     |
| APP-DESKTOP-JOURNEYS-MY-AI-004 | GIVEN Sovrium in English, WHEN the person chooses French in Settings, THEN Settings and the panel are in French at once, with nothing to restart                                                                                          | ✅     |

### Implementation References

- **Proofs.** In the desktop app's UI harness (`specs/desktop/journeys/my-ai.spec.ts`): `-001` to `-004`. That the next request in every window goes to the new AI is the builder's (`CLI-ASSIST-013`). Keeping the language the next day is `APP-DESKTOP-JOURNEYS-COME-BACK-003`.
- **Related**: `US-DESKTOP-JOURNEYS-FIRST-APP`, `US-DESKTOP-JOURNEYS-COME-BACK`.
