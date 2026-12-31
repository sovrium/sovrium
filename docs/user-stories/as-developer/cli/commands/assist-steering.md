# The Desktop Editor's Builder Keeps a Small Model on the Request

> **Feature Area**: CLI - how the desktop app's builder process steers the model it talks to
> **Command**: `sovrium assist --apps <list file> --app <id>` (started by the desktop app; never typed by the person)
> **E2E Specs**: `specs/cli/commands/assist-steering.spec.ts`
> **Decisions**: DEC-1975 and DEC-1977 in [decisions.md](../../../decisions.md)
> **Companion Stories**: [the desktop editor's builder](./assist.md) (`US-CLI-COMMANDS-ASSIST`) · [my request is done when it can only mean one thing](../../../as-business-owner/ai/edit-operations-resolve.md) (`US-AI-EDIT-OPERATIONS-RESOLVE`)

---

## US-CLI-COMMANDS-ASSIST-STEERING: The builder keeps a small model on what the person asked

**As a** developer of the desktop app,
**I want to** have the builder to keep a small local model on the person's request,
**so that** the person's app never changes in ways they did not ask for, and a call the operations
handed is made rather than talked about.

**Status**: `[~]` Partial

### What the builder holds

Once an answer says a request cannot be done here, nothing more is changed for that request: the
model is told so, and the person hears what cannot be done. A call an answer shows is reminded once,
however the answer writes it. The app's description opens the person's turn, introduced as data, and
the person's words close it, so the model starts from the request rather than from describing the app. The
instructions ask the model to make the call first and say what changed after.

### Implementation References

- The builder's loop: `src/application/use-cases/ai/assist-turn.ts`
- The reminder rule: `src/application/use-cases/ai/assist-model-call.ts`
- The instructions and the opening: `src/cli/commands/assist-prompt.ts`, `src/cli/commands/assist-conversation.ts`

### Acceptance Criteria

| Spec ID        | Criterion                                                                                                                                                                                                                              | Status |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-ASSIST-065 | GIVEN a model handed a ready call by an operation's answer, WHEN its next reply makes no call, THEN it is reminded once to make it, the call is made and the change is shown; a second reply without a call ends the request           | ✅     |
| CLI-ASSIST-066 | GIVEN a model that asks for a Slack message, is refused as out of reach, then adds a detail in its place, WHEN the request runs, THEN the detail is not added, the app's file is unchanged, and the request ends with a reply          | ✅     |
| CLI-ASSIST-067 | GIVEN an answer that shows the call to make as "as in {…}" without naming the operation, WHEN the model replies without a call, THEN it is reminded once and the call it then makes is done                                            | ✅     |
| CLI-ASSIST-068 | GIVEN an app with clients and invoices, WHEN the person makes a first request, THEN the system message holds the instructions, then the app's description closed by its end marker, and the next message is exactly the person's words | ✅     |
| CLI-ASSIST-084 | GIVEN the studio, WHEN the person makes a request, THEN the instructions say only the app's name is changed from the menu, and that its colour and everything else change through the tools                                            | ✅     |
| CLI-ASSIST-085 | GIVEN a model refused and then claiming the change was made, WHEN the request ends with nothing changed, THEN the person reads the builder's own sentence that nothing was changed before the model's words                            | ✅     |
| CLI-ASSIST-086 | GIVEN a model adding an automation emailing an outside address, WHEN the request runs, THEN the person gets a card to allow it, naming the address in what is at stake, and the file is unchanged                                      | ✅     |
| CLI-ASSIST-087 | GIVEN an app whose names run past what the description holds, WHEN the person makes a request, THEN the description ends with its end marker and no quoted name in it is cut                                                           | ✅     |
| CLI-ASSIST-088 | GIVEN a model paused on a question the person answers in their own words, then refused as out of reach, WHEN the model then adds a detail in its place, THEN the detail is not added and the app's file is unchanged                   | ✅     |
| CLI-ASSIST-089 | GIVEN a French interface, WHEN the person makes a request, THEN the instructions say to call a kind of thing « liste » and a detail « détail »                                                                                         | ✅     |
