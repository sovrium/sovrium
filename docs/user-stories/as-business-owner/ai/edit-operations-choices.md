# When My Request Could Mean a Few Things, I Pick One

> **Feature Area**: App changes - the choices an edit operation offers when a call has a few readings the app can count
> **Role**: Business owner
> **E2E Specs**: `specs/ai/edit-operations-choices.spec.ts`
> **Decisions**: DEC-1978 in [decisions.md](../../decisions.md)
> **Companion Stories**: [my request is done when it can only mean one thing](edit-operations-resolve.md) (`US-AI-EDIT-OPERATIONS-RESOLVE`), [the builder asks me with choices](../../as-developer/cli/commands/assist-guided.md) (`US-CLI-COMMANDS-ASSIST-GUIDED`)

## Context

When the app leaves one reading, the operations make the change. When it leaves a few, the app can
count them itself. So the refusal carries them as choices, each a complete call, and whoever reads it,
the desktop or an AI, can make the one the person picks.

---

## US-AI-EDIT-OPERATIONS-CHOICES: When my request could mean a few things, I pick one

**As a** business owner,
**I want to** be offered the few things my request could mean in my app,
**so that** I pick one instead of explaining it again in my own words.

**Status**: `[x]` Complete

### What is offered, and what never is

A setting asked of a kind of thing offers each of its details. A kind of thing the app does not have
offers each kind it has, and adding the asked one as new. Each choice is labelled with the app's own
names and is the complete call it stands for. Making it writes what that call written out writes.

No choice ever asks for a value, a name or any text. When more than six things could be meant, no
choice is offered and the answer says how to call again. A call that cannot be made here, or that is
written wrongly, offers no choice.

### Implementation References

- The operations' answers: `src/domain/models/api/config/edit-operation-result.ts`
- Where a refusal is made: `src/domain/models/app/edit-operation-plan-service.ts`

### Acceptance Criteria

| Spec ID    | Criterion                                                                                                                                                                                                                                                        | Status |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-OP-177 | GIVEN customers with a name and an email, WHEN the customers themselves are to be unique, THEN nothing is written and the answer offers the name and the email, each as the call that makes it unique                                                            | ✅     |
| CLI-OP-178 | GIVEN clients and invoices, WHEN a page of customers is asked, THEN nothing is written and the answer offers the clients, the invoices, and adding customers as new                                                                                              | ✅     |
| CLI-OP-179 | GIVEN customers with a name and an email, WHEN the call a choice stands for is made, THEN it writes what the written-out call writes                                                                                                                             | ✅     |
| CLI-OP-180 | GIVEN customers with seven details, WHEN the customers themselves are to be unique, THEN no choice is offered and the answer still says how to call again                                                                                                        | ✅     |
| CLI-OP-191 | GIVEN invoices with a status, WHEN the status is to be removed named as a kind of thing, THEN nothing is written and the status of the invoices is offered as the one choice                                                                                     | ✅     |
| CLI-OP-192 | GIVEN clients with a page of the same name, WHEN the clients themselves are to be unique, THEN nothing is written and their details are offered                                                                                                                  | ✅     |
| CLI-OP-210 | GIVEN customers with two details shown under the same name, WHEN the customers themselves are to be unique, THEN no choice is offered; GIVEN a detail named with a line break and hidden characters, each label offered is on one line, cleaned, within 60 bytes | ✅     |
