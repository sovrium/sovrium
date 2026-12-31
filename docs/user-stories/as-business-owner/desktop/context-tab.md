# The Context Tab

> **Feature Area**: Desktop - Context
> **Role**: Business owner
> **Decision**: DEC-1882, DEC-1926, DEC-1929, DEC-1958; [ADR-092](../../../architecture/decisions/092-desktop-ai-chat-editor.md)

## Context

The panel has three tabs: Chat, Context, History. Context shows the words and rules the app has learned
from the person ("Overdue: an invoice past its due date and not paid"), so the person can check that the
assistant understood their business. It is read-only: a word or a rule is changed by asking in the chat,
like everything else.

---

## US-DESKTOP-CONTEXT-TAB: See the words and rules my app has learned

**As a** business owner,
**I want to** read the words and rules my app has learned from me,
**so that** I can check the assistant understood my business, and correct it when it did not.

**Status**: `[~]` Partial

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                 | Status |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-CONTEXT-TAB-001 | GIVEN an app, WHEN the person opens the Context tab, THEN it lists the words and the rules the app has learned, each with its meaning in business words and when it was learned           | ✅     |
| APP-DESKTOP-CONTEXT-TAB-002 | GIVEN the Context tab, WHEN the person reads it, THEN nothing on it can be edited in place, and one choice takes the person to the chat to ask for a change                               | [ ]    |
| APP-DESKTOP-CONTEXT-TAB-003 | GIVEN a word or a rule stated in the chat, WHEN the change is made, THEN it appears in the Context tab without a reload, even when the tab is already open                                | ✅     |
| APP-DESKTOP-CONTEXT-TAB-004 | GIVEN a request in the chat to change or remove a word or a rule, WHEN it is made, THEN the Context tab shows the new meaning or no longer lists it, and the change is in the History tab | [ ]    |
| APP-DESKTOP-CONTEXT-TAB-005 | GIVEN two apps, WHEN the person opens the Context tab in one, THEN only that app's words and rules are listed                                                                             | [ ]    |
| APP-DESKTOP-CONTEXT-TAB-006 | GIVEN more words and rules than the panel can show, WHEN the person scrolls the Context tab, THEN the last word and the last rule come into view inside the panel                         | ✅     |

### Rulings

- **The tab reads the app's glossary**: its words (with what each means, else "your word for" its
  label, and the words to avoid) and its rules. The decisions register
  is never shown. When a word was learned comes from the app's change history, and is left out when
  no version holds it. The tab reads again after each change.
- **"Remember this"** is one operation, `remember`, writing a word or a rule into the glossary. In the chat it shows as a change card, "Remembered: …" then "You find it in the Context tab." (DEC-1958).

### Implementation References

- **Related**: `US-DESKTOP-EDIT-LIVE`, `US-DESKTOP-START-PROJECT-003`, `US-DESKTOP-CHECKPOINTS-UNDO`.
- **Proofs.** In the desktop app's UI harness (`specs/desktop/context-tab.spec.ts`): `-001`, `-003` (the tab reads again when a change arrives while it is open, DEC-1958), `-006`. By the native side (one builder per window): `-005`.
