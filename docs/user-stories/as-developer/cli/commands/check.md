# Prove Who Can See What (`sovrium check <path> --as <who>`)

> **Feature Area**: CLI - Proving access as one person
> **Commands**:
>
> - `sovrium check <path> --as <role|anyone> [--about <name>] [--json]`
>
> **Role**: Business owner
> **E2E Specs**: `specs/cli/commands/check.spec.ts`
> **Schema**: `src/domain/models/api/tables/access-check.ts`
> **Decisions**: DEC-1919 in [decisions.md](../../../decisions.md)
> **Companion Stories**: [the edit operations](../../../as-business-owner/ai/edit-operations.md) (`US-AI-EDIT-OPERATIONS`, whose `set_access` makes the rules this proves) · [the business glossary](../../../as-business-owner/ai/glossary.md) (`US-AI-GLOSSARY`) · [`sovrium op`](./op.md)

## Context

"Only admins can see salaries" is one of the first rules an owner states, and the next question is always "so a member can't see them?". The owner's assistant has to answer it truthfully, and
cannot open a browser signed in as a member. One command answers it from the app itself, with the
same rules the running app applies, in an answer short enough for the smallest assistant.

---

## US-CLI-COMMANDS-CHECK: My assistant proves who can see what, as one person, in one command

**As a** business owner,
**I want to** ask my assistant whether a given kind of person can see or change something in my
app, and get an answer it has proved,
**so that** I can trust a rule I asked for before anyone relies on it.

**Status**: `[x]` Complete

### Asking as one person

The assistant runs `sovrium check <app> --as <who>`, where `who` is a role the app has (a
signed-in person holding it) or `anyone` (a visitor who is not signed in). Everyone who signs in
holds a role, so there is no third kind of person to ask about. A role the app does not have is
refused with the roles it has. In an app nobody signs in to there are no roles: asking as one is
refused with that reason and the way to ask instead, as `anyone`.

`--about <name>` narrows the answer to one kind of thing or one detail, found by the name the app
shows, the stored name, or a word of the business glossary, the way a search finds it.

Criteria: `CLI-CHECK-001`, `CLI-CHECK-005`, `CLI-CHECK-006`, `CLI-CHECK-008`.

### The answer

For each kind of thing: whether this person can see, add, change and delete its records; when a
rule lets them see only some records, a note saying so; which details they can read and which they
can change; and the rule that decided, in plain words. A kind of thing they cannot see is said to
be hidden from them the way the app hides it: asking for it, they are told it is not found.

The answer opens with one sentence of at most 500 bytes that answers the question, and the whole
answer stays under 4,096 bytes: past that, it names how many kinds of thing it left out and how to
ask about one. `--json` gives the same answer as one object for a tool.

The answer is the app's own: it is what that person's own requests to the running app receive.

Criteria: `CLI-CHECK-001`, `CLI-CHECK-002`, `CLI-CHECK-003`, `CLI-CHECK-004`, `CLI-CHECK-007`.

### Acceptance Criteria

| Spec ID       | Criterion                                                                                                                                                                                                                                                                                                                               | Status |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-CHECK-001 | GIVEN employees every member may read and a salary only admins may read, WHEN the assistant checks as a member about salaries, THEN the first sentence says a member sees employees but not their salary, within 500 bytes, and a signed-in member's employees indeed come without a salary                                             | ✅     |
| CLI-CHECK-002 | GIVEN employees with a salary only admins may read or change and invoices members may only read, WHEN the assistant checks the whole app as a member, THEN for each kind of thing what may be seen, added, changed and deleted, and which details read and change, is exactly what a signed-in member's own permissions request answers | ✅     |
| CLI-CHECK-003 | GIVEN payroll runs only admins may see, WHEN the assistant checks as a member, THEN payroll runs are hidden from members and answered as not found, and a signed-in member asking for them is told they are not found                                                                                                                   | ✅     |
| CLI-CHECK-004 | GIVEN clients anyone may see and invoices only signed-in people may see, WHEN the assistant checks as anyone, THEN clients are visible and invoices hidden, and a visitor who is not signed in reads the clients                                                                                                                        | ✅     |
| CLI-CHECK-005 | GIVEN an app with admin, member, viewer and manager roles, WHEN the assistant checks as an accountant, THEN it is refused naming the roles the app has                                                                                                                                                                                  | ✅     |
| CLI-CHECK-006 | GIVEN bookings and rooms in an app nobody signs in to, rooms open to anyone, WHEN the assistant checks as a member, THEN it is refused because nobody signs in and shows how to check as anyone; checked as anyone, rooms are visible and bookings hidden                                                                               | ✅     |
| CLI-CHECK-007 | GIVEN an app with twenty kinds of thing, WHEN the assistant checks it as a member, THEN the answer fits 4,096 bytes, its first sentence 500, and it says how many kinds of thing it left out and how to ask about one                                                                                                                   | ✅     |
| CLI-CHECK-008 | GIVEN bookings the business calls jobs in its glossary, WHEN the assistant checks as a member about jobs, THEN the answer is about the bookings                                                                                                                                                                                         | ✅     |

### Implementation References

- The use-case it runs for each kind of thing: `src/application/use-cases/tables/table-operations.ts` (the one behind the table permissions request).
