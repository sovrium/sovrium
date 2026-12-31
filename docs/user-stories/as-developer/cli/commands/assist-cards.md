# The Builder's Cards for What the App Keeps, What It Would Send Out and Going Back

> **Feature Area**: CLI - the desktop app's builder process (stdio, keyed JSON lines)
> **Command**: `sovrium assist --apps <list file> --app <id>` (started by the desktop app; never typed by the person)
> **E2E Specs**: `specs/cli/commands/assist-cards.spec.ts`
> **Decisions**: DEC-1958 (the remembered card, the send-outside card), DEC-1954 points 1 and 2, DEC-1934 point 3, DEC-2174 (History and going back)
> **Companion Stories**: [the desktop editor's builder](./assist.md) (`US-CLI-COMMANDS-ASSIST`, the contract these criteria extend) · [the app keeps my words and rules](../../../as-business-owner/ai/remember.md) (`US-AI-REMEMBER`) · [records never open to more people without me](../../../as-business-owner/ai/edit-operations-consent.md) (`US-AI-EDIT-OPERATIONS-CONSENT`) · the person's side: [edit the app live](../../../as-business-owner/desktop/edit-live.md) (`US-DESKTOP-EDIT-LIVE`, `APP-DESKTOP-EDIT-LIVE-027`, `-028`)

---

## US-CLI-COMMANDS-ASSIST-CARDS: The chat says, in my words, what my app kept, what it would send outside and what going back takes with it

**As a** person who changes their app by talking to it in the desktop app,
**I want to** see a word or a rule I stated confirmed as kept, with where to find it, and be asked before an automation emails my records outside my app or before I go back to an earlier version of it,
**so that** I know my assistant understood me, and nothing leaves my app, or goes back, without my yes.

**Status**: `[x]` Complete

### Rulings

- **"Remembered" is a change card.** The builder writes its text in the window's language, two
  lines: the remembered line, then where to find it. No page to show, and
  the transcript keeps it, so a replayed conversation draws it the same. A word kept with no
  meaning reads "Remembered: “{term}”." (FR "Retenu : « {term} ».").
- **The send-outside hold is a `confirm` card of kind `send-outside`.** Its sentence says the
  automation would email details of the records to an address outside the app each time it runs,
  and that it starts only once the person says yes. The counted list carries what the engine's
  hold reports: the records sent to the address, and how many are recorded now. Declining writes
  nothing, so nothing reaches History, and ends the request, as a no on any card does
  (`CLI-ASSIST-060`).
- **Going back asks first, always.** History holds one line for each change, with a way back to
  before it. The card says how many later changes go too, and no word of it for the last change.
  A going back is a line of its own on top: it erases none, and can itself be gone back on.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                                                                                                                                                                                         | Status |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-ASSIST-057              | GIVEN a window in English and a model that keeps the owner's word "Job" for the invoices while asked for something else, WHEN the word is kept, THEN the change card reads "Remembered: “Job” means an invoice over 1,000 euros." and, on a line of its own, "You find it in the Context tab.", with no page to show and no undo; the conversation read again holds the same card | ✅     |
| CLI-ASSIST-058              | GIVEN a window in French and a model that keeps the rule "On n’envoie jamais de facture le dimanche" about the invoices, WHEN the rule is kept, THEN the change card reads "Retenu : On n’envoie jamais de facture le dimanche" and, on a line of its own, "Tu le retrouves dans l’onglet Contexte.", with no page to show and no undo                                            | ✅     |
| CLI-ASSIST-059              | GIVEN two invoices and a model that emails each new invoice to the accountant's address, WHEN the engine holds it, THEN the person is asked on a card of the send-outside kind whose sentence says it starts only once they say yes, counting the two invoices with the address, and the app's file is unchanged; declining it writes nothing                                     | ✅     |
| CLI-ASSIST-106              | GIVEN a request that made two changes, WHEN the person opens History, THEN it holds one line for each, each with its own way back, and no other; a going back is a line on top that erases none and can itself be gone back on                                                                                                                                                    | ✅     |
| CLI-ASSIST-107              | GIVEN two changes and no record since, WHEN the person goes back to before one of them, THEN a card asks first, in the window's language; it says how many later changes go too, and says nothing of it for the last change                                                                                                                                                       | ✅     |
| CLI-ASSIST-CARDS-REGRESSION | The remembered word, the remembered rule in French, the send-outside card declined, and going back asked first with one line for each change, against the scripted model                                                                                                                                                                                                          | ✅     |

### Implementation References

- **The card's words**: `src/cli/commands/assist-words.ts` (the change card) and
  `src/cli/commands/assist-consent.ts` (the confirmation card's kind and sentence).
- **The contract**: `src/domain/models/api/config/builder-channel.ts` (`confirm.kind`).
- **The hold**: `src/cli/commands/mcp-config-write-hold.ts`.
