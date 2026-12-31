# Design System — `ai-chat` speakers

> **Feature Area**: Design System — the conversation panel, who speaks in each turn
> **Schema**: `src/domain/models/app/pages/components/component-types/ai/ai-chat.ts`
> **E2E Spec**: `specs/design-system/component-types/ai/ai-chat-speakers.spec.ts`
> **Decision**: DEC-1845

---

## Overview

`ai-chat` tells who speaks only by the side and the colour of each turn. This story names every turn: always for assistive technology, through the turn's accessible name, and on screen when the author sets `showNames`. It extends `US-DESIGN-SYSTEM-COMPONENT-TYPES-AI-AI-CHAT`; the bubble keeps holding exactly the message text there (`-002`), so the name sits above the bubble, inside the turn's `message`, never inside the bubble.

The names are drawn by the server into the page: the reader's turn takes the signed-in account's name (the in-app chat answers signed-in readers only); the agent's turn takes the agent's `embed.title`, else its `name`. The name is a part of its own, `name`, which `design.components.ai-chat` can style.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-AI-AI-CHAT-SPEAKERS: who speaks in each chat turn

**As a** schema author,
**I want to** have each turn of an `ai-chat` say who wrote it, and write those names above the turns when my brand asks for it,
**so that** a screen-reader user hears who speaks before what is said, and a brand whose rule names every speaker can follow it in an AI chat.

### Configuration

```yaml
agents:
  - name: bookkeeper
    systemPrompt: You answer questions about the invoices of Atelier Verdier.
    embed:
      title: Atelier Verdier assistant
pages:
  - name: assistant
    path: /assistant
    components:
      - type: ai-chat
        agent: bookkeeper
        showNames: true
```

### Acceptance Criteria

| Spec ID                                                 | Criterion                                                                                                                                                                                                         | Status |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-SPEAKERS-001        | With `showNames: true`, a signed-in reader who asks a question sees her account's name above her turn and the agent's title above the answer, each outside the bubble, which still holds exactly the message text | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-SPEAKERS-002        | An agent with no `embed.title` is named by its `name`, and the turns replayed with `showHistory` carry the same names as new ones                                                                                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-SPEAKERS-003        | Without `showNames`, no name is drawn on screen and each turn reads exactly its message, yet each turn's accessible name is its speaker's name                                                                    | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-SPEAKERS-004        | A `name` part class from `design.components.ai-chat` lands on the name of both turns                                                                                                                              | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-SPEAKERS-005        | A reader whose account has no name is named You, on screen and for assistive technology, and her email appears nowhere in the turn                                                                                | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-CHAT-SPEAKERS-REGRESSION | A reader asks a named chat a question, sees who speaks in each turn, and the name is styled by the design entry; an unnamed chat still tells assistive technology who speaks                                      | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/ai/ai-chat.ts` (`showNames`)
- **E2E Spec**: `specs/design-system/component-types/ai/ai-chat-speakers.spec.ts`
