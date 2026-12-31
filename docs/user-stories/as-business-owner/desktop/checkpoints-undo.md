# History and Going Back

> **Feature Area**: Desktop - History
> **Role**: Business owner
> **Decision**: DEC-1856, DEC-1882, DEC-1894, DEC-1926, DEC-1930, DEC-2174; [ADR-092](../../../architecture/decisions/092-desktop-ai-chat-editor.md)

## Context

A change the person does not want is corrected by asking for another one: the AI editor has no undo and
no redo. History only grows. It lists every change in business words, each with one button, "Go back
to before this change", which puts the app as it was then. That going back is a new change on top: it erases nothing from History,
asks first, counts what the records would lose, and brings back the values it can.

---

## US-DESKTOP-CHECKPOINTS-UNDO: Read what changed, and go back to a version that worked

**As a** business owner,
**I want to** read every change in my own words, and go back to an earlier version of my app,
**so that** I can try things with the assistant without being afraid of breaking the app my team relies on.

**Status**: `[x]` Complete

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                                                                                                            | Status |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESKTOP-CHECKPOINTS-UNDO-003 | GIVEN several changes, WHEN the person opens the History tab, THEN each reads in business words with its date, newest first, says whether it touched data, and offers "Go back to before this change"                                                                                                                | ✅     |
| APP-DESKTOP-CHECKPOINTS-UNDO-004 | GIVEN the History tab, WHEN the person chooses "Go back to before this change" on one of them, THEN the app is as it was before that change, after a confirmation that counts what will change                                                                                                                       | ✅     |
| APP-DESKTOP-CHECKPOINTS-UNDO-005 | GIVEN records created since a change, WHEN the person goes back to before it, THEN the confirmation counts those records and says which stay and which would be removed, before anything is removed                                                                                                                  | ✅     |
| APP-DESKTOP-CHECKPOINTS-UNDO-008 | GIVEN a going back, WHEN it finishes, THEN it is a new entry on top of the History tab, every earlier entry is still there, and it can itself be gone back on                                                                                                                                                        | ✅     |
| APP-DESKTOP-CHECKPOINTS-UNDO-009 | GIVEN a History taller than the panel, WHEN the person scrolls it, THEN the oldest entry comes into view inside the panel, with its button to go back                                                                                                                                                                | ✅     |
| APP-DESKTOP-CHECKPOINTS-UNDO-010 | GIVEN a going back asked in History, WHEN Sovrium works out what it would change, then puts the app back, THEN the chat says each step, takes one yes even when it is pressed twice, lets no other going back start, and says when it is done                                                                        | ✅     |
| APP-DESKTOP-CHECKPOINTS-UNDO-011 | GIVEN a going back that would delete values, leave records, open records to anyone or send outside the app, WHEN the card asks, THEN its button says that it goes back, and its title names the danger when there is one                                                                                             | ✅     |
| APP-DESKTOP-CHECKPOINTS-UNDO-012 | GIVEN a going back asked in History, WHEN it cannot be done, THEN the chat says that the app did not go back, and why, and another going back can start                                                                                                                                                              | ✅     |
| APP-DESKTOP-CHECKPOINTS-UNDO-013 | GIVEN an app changed three times, its records filled in between, WHEN the person goes back from History on a change that holds nothing, one that holds a value and one whose records the app keeps, THEN the chat shows the builder's own words: no record is lost, how many values go, and why the third is refused | ✅     |

Withdrawn ([DEC-2174](../../decisions.md)): `APP-DESKTOP-CHECKPOINTS-UNDO-001`, `-002`, `-006`, `-007`. The ids are not used again. The story keeps its id.

### Rulings

- **Going back returns the configuration only.** Records whose kind of thing and details
  still exist stay, and the card counts them and says they stay. A going back that would delete values
  is a data-loss card counting every loss, written only after the yes; a yes given while more were
  recorded asks again.
- **A kind of thing that holds records is never deleted by going back.** It is refused at once with their
  number, and says to delete them for good first, as asking the AI to remove it does: a card must not
  ask for a yes that nothing can follow.
- **The values dropped by an agreed loss come back** when the person goes back to before it: into the
  records that still exist, where the detail is still empty, up to 100,000 records per kind of thing.
  They are kept with the change's line in History, as long as it is listed. The card counts those that
  cannot come back, before the yes.
  Records deleted since, and the values of a kind of thing removed whole, do not.
- **A going back is said from the press to its end.** The chat says that it is working out what would
  change, then that the app is being put back, then that it is done, in the words of its new line in
  History. One that cannot be done says why. None ends in silence (`CLI-ASSIST-108`, `-109`).
- **One "Go back" for each change**, in History and nowhere else (DEC-2174 point 7): none on a card of
  the chat, none on a stopped request, no separate row for the points a session saves.
- **It asks every time**, records at stake or not, and says how many later changes go too: some would
  otherwise think that only the change they pressed on goes. A change alone is taken back by asking.
- **The card names things as the person knew them** before the request, whatever the request renamed.

### Implementation References

- **In the code**: the engine's config history (`src/cli/commands/history.ts`; story `docs/user-stories/as-developer/cli/config-history.md`).
- **Related**: `US-DESKTOP-EDIT-LIVE` (stopping a request partway).
- **Proofs.** In the desktop app's UI harness (`specs/desktop/checkpoints-undo.spec.ts`): `-003` to `-005` and `-008` to `-013`; `-005`, `-008` and `-013` with a builder that runs behind the panel. On the builder (`US-CLI-COMMANDS-ASSIST`): `CLI-ASSIST-019`, `-027` and `-106`; the values brought back by `CLI-OP-STARTS-022` to `-024`; the files put back by `CLI-OP-FILES-010`, `-011`, `-017`, `-018`, `-022`.
