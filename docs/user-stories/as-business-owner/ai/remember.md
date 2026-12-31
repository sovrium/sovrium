# The App Keeps My Words and Rules

> **Feature Area**: App changes - what the person teaches the assistant in passing
> **Role**: Business owner
> **E2E Specs**: `specs/ai/edit-operations.spec.ts` (the `remember` block)
> **Decisions**: DEC-1929, DEC-1954 and DEC-1958 in [decisions.md](../../decisions.md)
> **Companion Stories**: [change my app by saying what I need](edit-operations.md) (`US-AI-EDIT-OPERATIONS`), [my business's words](glossary.md) (`US-AI-GLOSSARY`)

## Context

A person teaches their assistant while asking for something else: "we call them customers", "we
never invoice on a Sunday". Said once, it should never need saying again, to this assistant or to
the next one.

---

## US-AI-REMEMBER: The app keeps each word and rule I state, whichever assistant I talk to

**As a** business owner,
**I want to** have every word and rule I state in a conversation kept by my app,
**so that** any assistant I talk to later already knows them and I never explain them twice.

**Status**: `[~]` Partial

The person says "we call them customers, never clients", "a job is an invoice over 1,000 euros" or
"we never send an invoice on a Sunday" while asking for something else. The assistant records it
then, in the same conversation, with one call: a word of the business (`term`, with what it means,
what in the app it stands for and the words to avoid) or a rule (`rule`, a sentence, with what it
is about when it is about one thing). Exactly one of the two per call. It is written into the app's
glossary, never into its decisions register. The same word again replaces its entry, the same rule
again changes nothing, and `forget` removes the entry; forgetting something the app does not hold
is refused with the nearest words it does hold. The answer starts "Remembered", in the person's
words. The assistant remembers nothing else: no preference about how it talks, no record data.
Every door that changes the app offers it: `sovrium op`, an AI tool connected to one app, and the
desktop's own assistant.

### Acceptance Criteria

| Spec ID    | Criterion                                                                                                                                                                                                                                                                                                                                                          | Status |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-OP-108 | GIVEN clients and no glossary, WHEN the owner's word "Customer" is remembered for the clients, with its meaning and "client" to avoid, THEN it is done, the answer starting "Remembered", the glossary holds the word for the clients, the app is valid, and a search for customers finds the clients                                                              | ✅     |
| CLI-OP-109 | GIVEN the word "Customer" remembered, WHEN it is said again with a new meaning, then a word never learnt is forgotten, then "Customer" is forgotten, THEN the one entry takes the new meaning, the unknown word is refused as not found offering "Customer" with nothing written, and the last leaves no entry and the clients untouched                           | ✅     |
| CLI-OP-110 | GIVEN invoices, WHEN "we never send an invoice on a Sunday" is remembered about them, then said again, THEN the glossary holds the rule about the invoices, no decision record is written, the app is valid, and the second call is done with the file keeping its bytes                                                                                           | ✅     |
| CLI-OP-111 | GIVEN clients and invoices, WHEN a call holds both a word and a rule, or neither, THEN each is refused saying it takes one word or one rule, and nothing is written                                                                                                                                                                                                | ✅     |
| CLI-OP-112 | GIVEN invoices and an AI tool connected to this one app, WHEN the owner tells it what a job is, THEN the tool's remember is done and the glossary holds the word for the invoices                                                                                                                                                                                  | ✅     |
| —          | GIVEN the desktop's assistant, WHEN the person states a word or a rule while asking for something else, THEN it calls remember in that request and its change card reads "Remembered: …" in the person's words, then "You find it in the Context tab.", with no "Show me" (proved in the builder's specs, `US-CLI-COMMANDS-ASSIST-CARDS`: CLI-ASSIST-057 and -058) | [ ]    |
| —          | GIVEN an app with words and rules, WHEN a request starts in the desktop's assistant, THEN the model receives them as context within the request's byte budget (proved in the builder's specs)                                                                                                                                                                      | [ ]    |

### Implementation References

- The operation table `src/domain/models/api/config/edit-operations.ts` and its arguments
  `src/domain/models/api/config/edit-operation-arguments.ts`.
- The glossary it writes: `src/domain/models/app/glossary/glossary.ts`.
