# My App Answers to the Words I Read on It

> **Feature Area**: App changes - the names a call may use, the words an answer uses, and what the AI is told
> **Role**: Business owner
> **E2E Specs**: `specs/ai/edit-operations-words.spec.ts`
> **Decisions**: DEC-2173 in [decisions.md](../../decisions.md)
> **Companion Stories**: [keep changing my app after the first day](edit-operations-coverage.md) (`US-AI-EDIT-OPERATIONS-COVERAGE`), [the business’s own words](glossary.md) (`US-AI-GLOSSARY`)

## Context

An app in two languages writes each word once per language and refers to it by a key. The person never
sees the key: they are understood, and answered, by the words.

---

## US-AI-EDIT-OPERATIONS-WORDS: My app answers to the words I read on it

**As a** business owner,
**I want to** name things as I read them on the screen, in the language I read them in,
**so that** I am understood, and what I am told is about my app and not about its file.

**Status**: `[x]` Complete

### Names

A kind of thing, a detail, a page or an automation answers to every word the app shows for it, in
every language it declares, and to its stored name. Answers and cards use the word of the app's own
language.

### A rename

The old word gives way to the new one wherever it stands as a label: menu, page titles, headings,
buttons, lists and forms. Longer sentences are left, and counted in the answer.

### Implementation References

- The parts and their names: `src/domain/models/app/edit-operation-app-parts-service.ts`
- Singular and plural: `src/domain/kernel/matching/business-name-match.ts`
- What the AI is told: `src/domain/models/app/edit-operation-app-digest-service.ts`, `src/cli/commands/assist-history.ts`
- The words of the app's default language: `src/domain/models/app/edit-operation-app-words-service.ts`
- What a search answers: `src/domain/models/app/edit-operation-found-words-service.ts`, `src/domain/models/app/edit-operation-found-places-service.ts`
- The names a person may have said: `src/domain/models/app/edit-operation-said-name-service.ts`
- The words of a page or a form: `src/domain/models/app/edit-operation-screen-parts-service.ts`
- Two kinds of thing of the same name: `src/domain/models/app/edit-operation-told-apart-service.ts`, `src/domain/models/app/edit-operation-several-kinds-service.ts`
- What a rename changes: `src/domain/models/app/edit-operation-rename-plan-service.ts`, `src/domain/models/app/edit-operation-app-labels-service.ts`, `src/domain/models/app/edit-operation-word-change-service.ts`

### Acceptance Criteria

| Spec ID                 | Criterion                                                                                                                                                                                                                                                       | Status |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-OP-WORDS-001        | GIVEN an app in English and French, WHEN a detail is added to "Clients" and another to "Entreprises", THEN both are on the same kind of thing                                                                                                                   | ✅     |
| CLI-OP-WORDS-002        | GIVEN an app in English and French, WHEN each kind of operation is made, refused or held, THEN no answer holds a translation key, and each names things in the app’s own language                                                                               | ✅     |
| CLI-OP-WORDS-003        | GIVEN an app in English and French whose clients are "Entreprises" in French, WHEN that word is added as a new kind of thing, THEN nothing is written and the answer names the clients                                                                          | ✅     |
| CLI-OP-WORDS-004        | GIVEN an app in English and French, WHEN a detail shown under the French word of one the kind already has is added, THEN nothing is written and the answer names that detail                                                                                    | ✅     |
| CLI-OP-WORDS-005        | GIVEN an app in English and French whose menu, page title, heading and button say Clients or client, WHEN Clients become Customers, THEN each says Customers or customer in English, French is unchanged, and the answer says both                              | ✅     |
| CLI-OP-WORDS-006        | GIVEN an app in one language whose menu and page say Clients, WHEN Clients become Customers, THEN the menu, the page and the lists say Customers                                                                                                                | ✅     |
| CLI-OP-WORDS-007        | GIVEN a sentence of twelve words that says clients, WHEN Clients become Customers, THEN the sentence is unchanged and the answer says that one text still says clients                                                                                          | ✅     |
| CLI-OP-WORDS-008        | GIVEN campaigns, WHEN they become Series, THEN the app says Series for several and for one                                                                                                                                                                      | ✅     |
| CLI-OP-WORDS-009        | GIVEN a page shown in the menu as "Supplier bills" at /bills, WHEN "Supplier bills" is removed as a page or looked for, THEN that page is the one found                                                                                                         | ✅     |
| CLI-OP-WORDS-010        | GIVEN an app in many files and two languages, WHEN a request is sent, THEN what the AI reads names each kind of thing with its details, in the app’s own words                                                                                                  | ✅     |
| CLI-OP-WORDS-011        | GIVEN deals with twelve details, WHEN "Deals" is looked for, THEN the answer lists every one of them                                                                                                                                                            | ✅     |
| CLI-OP-WORDS-012        | GIVEN a request made on an app in many files and two languages, WHEN the person goes back to before it, THEN the card names no loss; with a record in what the request added, it is refused, naming that record in the app’s own words                          | ✅     |
| CLI-OP-WORDS-013        | GIVEN quotes and invoices that each have their own "Lines", WHEN a request is sent, THEN the AI reads "Lines of Quotes" and "Lines of Invoices"; a detail added to "Lines" alone is refused naming both, and one added to "Lines of Invoices" is on those alone | ✅     |
| CLI-OP-WORDS-014        | GIVEN an app in English and French, WHEN a choice, a French word, or a page with the word "page" beside its name is looked for, THEN the answer names where it is                                                                                               | ✅     |
| CLI-OP-WORDS-REGRESSION | A detail added by its French word, a duplicate refused, a rename seen in the menu, and what the AI reads, on one app in two languages                                                                                                                           | ✅     |
