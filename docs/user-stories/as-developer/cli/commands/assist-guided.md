# The Desktop Editor's Builder Asks the Person With Choices

> **Feature Area**: CLI - how the desktop app's builder turns an operation's choices into a question the person answers with a tap
> **Command**: `sovrium assist --apps <list file> --app <id>` (started by the desktop app; never typed by the person)
> **E2E Specs**: `specs/cli/commands/assist-guided.spec.ts`
> **Decisions**: DEC-1978, and DEC-2126 (what the model is told of a tap) in [decisions.md](../../../decisions.md)
> **Companion Stories**: [when my request could mean a few things, I pick one](../../../as-business-owner/ai/edit-operations-choices.md) (`US-AI-EDIT-OPERATIONS-CHOICES`) · [the builder keeps a small model on the request](./assist-steering.md) (`US-CLI-COMMANDS-ASSIST-STEERING`)

---

## US-CLI-COMMANDS-ASSIST-GUIDED: The builder asks the person with choices, and the tap makes the call

**As a** developer of the desktop app,
**I want to** have the builder turn an operation's choices into a question with the window's chips,
and make the call of the chip the person taps,
**so that** a small model only relays, and the person's app changes as the person picked.

**Status**: `[x]` Complete

### What the builder does

An answer carrying choices pauses the request on a question whose choices are their labels, and the
model is not asked again until the person answers. A tap answers with the label's exact words; the
builder makes that choice's call itself, with the same holds as any call, then asks the model once to
say what changed. The model is told of the tap in the answer to its own call: what the person chose,
the call the builder made for it and what that call answered. A call the model did not make is never
sent back as one of its own. Words that are not one of the labels are the person's words to the model. A label
sent after its question has closed makes nothing by itself. A choice only ever answers a call the AI
just made: nothing in the window changes the app without words in the chat.

### Implementation References

- The builder's loop: `src/application/use-cases/ai/assist-turn.ts`
- The question and its answer: `src/cli/commands/assist-session.ts`

### Acceptance Criteria

| Spec ID        | Criterion                                                                                                                                                                                                                                                     | Status |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-ASSIST-080 | GIVEN a model that asks for a page of customers in an app keeping clients, WHEN the answer offers the clients and adding customers as new, THEN the window gets a question with the offered choices, the file is unchanged, and the model is not asked again  | ✅     |
| CLI-ASSIST-081 | GIVEN that question, WHEN the person taps adding customers as new, THEN the customers are added, a change is shown, and the model is asked once with that call and its answer                                                                                 | ✅     |
| CLI-ASSIST-082 | GIVEN that question, WHEN the person writes words that are not one of the choices, THEN the builder makes nothing itself and the model reads those words                                                                                                      | ✅     |
| CLI-ASSIST-083 | GIVEN a request whose question has closed, WHEN a choice's label is sent for it, THEN the builder makes nothing itself and the file is unchanged                                                                                                              | ✅     |
| CLI-ASSIST-092 | GIVEN a provider that refuses a tool call it did not sign, as Gemini does, WHEN the person taps a choice, THEN the choice is made once, the request goes on to its end, and every call sent back to the provider is one it made, with its signature unchanged | ✅     |
