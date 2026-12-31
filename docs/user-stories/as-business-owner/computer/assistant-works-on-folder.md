# Let My Assistant Work on a Folder

> **Feature Area**: Computer - Agent tools
> **Role**: Business owner
> **Decision**: DEC-1891; [ADR-115](../../../architecture/decisions/115-computer-action-family.md)
> **Developer's view**: [Agent tools on the computer](../../as-developer/ai/agents/computer-tools.md)

## Context

Some paperwork needs judgement, not a fixed rule: read each new contract, find the client, file it in
the right place. The owner's app can hold an assistant that does this on its own, on a schedule or
when something happens, inside the folders she chose. It reads freely; it changes nothing on her
computer before someone approves.

An assistant that works on her computer either runs only on its own, or is one only the app's
admins can chat with. A member, a client or a visitor can never chat
with it, and it is never placed on a page. In a chat as on its own, every change it would make on
the computer waits for approval.

---

## US-COMPUTER-ASSISTANT-WORKS-ON-FOLDER: Let an assistant of my app sort my documents, with my approval for every change

**As a** business owner,
**I want to** an assistant in my app to read the documents in my folders and propose where they go,
**so that** recurring sorting is done for me, and nothing on my computer changes without my say.

**Status**: `[ ]` Not Started

### Acceptance Criteria

| Spec ID | Criterion                                                                                                                                                                                                           | Status |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| —       | GIVEN the person asks "every Monday, read the new contracts in Contracts, add each one to the Contracts table, and file it in a subfolder per client", WHEN Monday comes, THEN the table has a row per new contract | [ ]    |
| —       | GIVEN that assistant, WHEN it wants to move a contract, THEN the move waits until the person approves it, and is listed with the file's name and where it would go                                                  | [ ]    |
| —       | GIVEN she rejects a move, WHEN the assistant goes on, THEN the file stays where it was                                                                                                                              | [ ]    |
| —       | GIVEN the assistant was given the Contracts folder only, WHEN it tries to read another folder, THEN it cannot, and the activity says so                                                                             | [ ]    |
| —       | GIVEN an assistant that both reads her files and sends emails, WHEN the assistant is set up, THEN every email it wants to send waits for her approval, so nothing she keeps on her computer leaves by mail unseen   | [ ]    |
| —       | GIVEN she is an admin of her app and chats with that assistant, WHEN she asks it to file a contract, THEN it proposes the move and waits for her approval before anything changes                                   | [ ]    |
| —       | GIVEN the person asks to let a member, a client or a visitor chat with that assistant, WHEN the assistant explains, THEN it says an assistant that works on her computer talks only with the app's admins           | [ ]    |
| —       | GIVEN the assistant's past runs, WHEN she reads them, THEN she sees which files it read and what it did, never the files' contents                                                                                  | [ ]    |

### Implementation References

- **Related**: `US-AI-AGENTS-COMPUTER-TOOLS`, `US-COMPUTER-GRANT-FOLDER`.
