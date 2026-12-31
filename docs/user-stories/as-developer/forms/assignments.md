# Assigning a Form to People

> **Feature Area**: Forms — assigning a form to named people and following who answered, built from what ships
> **Schema**: `src/domain/models/app/forms/access.ts`, `src/domain/models/app/automations/trigger/form.ts`, `src/domain/models/app/automations/actions/record/update.ts`

## US-FORMS-ASSIGNMENTS: Assigning a form to people and following who answered

**As a** developer,
**I want to** assign a form to the people who must answer it and see, on a page only the organiser opens, who has answered and who has not,
**so that** an organiser running an induction review, an annual declaration or a staff survey can chase the people who are late without keeping a list by hand.

### Overview

Nothing new is configured for this: the assignment is app data, as DEC-1483 ruled for invitations. The organiser files one row per person in an `assignments` table, the form is limited to the assignees' role, a form-trigger automation stamps `answered_at` on the submitter's own row, and a page filtered on an empty and a non-empty `answered_at` shows both lists. The marking step runs as the system (a form run nobody started by hand), with its target fixed by `{{trigger.user.id}}`, so an assignee holds no write on the table and cannot mark anyone answered, herself included, except by answering (DEC-1563).

### Configuration

```yaml
auth:
  strategies: [{ type: emailAndPassword }]

tables:
  - id: 1
    name: assignments
    fields:
      - { id: 1, name: person, type: user, required: true }
      - { id: 2, name: form, type: single-line-text, required: true }
      - { id: 3, name: answered_at, type: datetime }
      - { id: 4, name: created_by, type: created-by }
    permissions: { read: authenticated, create: [admin], update: [admin], delete: [admin] }
    rowLevelPermissions:
      read: { when: { field: person, operator: eq, value: $currentUser.id } }

forms:
  - id: 1
    name: safety-induction-review
    title: Safety induction review
    access: { require: [member] }
    submitTo: { storeSubmission: true }
    fields:
      - { kind: standalone, name: feedback, inputType: long-text, required: true }

automations:
  - name: mark-assignment-answered
    trigger: { type: form, form: safety-induction-review }
    actions:
      - name: stampAnswer
        type: record
        operator: update
        props:
          table: assignments
          filter:
            logic: and
            conditions:
              - { field: person, operator: equals, value: '{{trigger.user.id}}' }
              - { field: form, operator: equals, value: safety-induction-review }
              - { field: answered_at, operator: isEmpty }
          data: { answered_at: '{{now}}' }
```

The follow-up page is limited to `admin` and holds two `list` components over `assignments`, filtered on `answered_at` `isEmpty` and `isNotEmpty`.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                     | Status |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-ASSIGNMENTS-001        | Each assignee reads only her own assignment while the organiser reads all of them                             | ✅     |
| APP-FORMS-ASSIGNMENTS-002        | An assignee who submits the form has her own assignment marked answered and nobody else's                     | ✅     |
| APP-FORMS-ASSIGNMENTS-003        | A submitter cannot mark someone else's assignment answered, through the form or the records API               | ✅     |
| APP-FORMS-ASSIGNMENTS-004        | The organiser's follow-up page lists who has not answered and who has, and answers 404 to anyone else         | ✅     |
| APP-FORMS-ASSIGNMENTS-005        | A visitor who is not signed in, or a signed-in person with no assignment, changes no assignment by submitting | ✅     |
| APP-FORMS-ASSIGNMENTS-006        | Once an assignee's account is erased, her assignment row is deleted and she leaves both follow-up lists       | ✅     |
| APP-FORMS-ASSIGNMENTS-REGRESSION | An organiser assigns a form to people and follows who answered                                                | ✅     |

### Erasure

`person` is required, so an assignment cannot exist without the person it names. Erasing her account deletes her assignment rows, as it deletes the rows her `created-by` names (DEC-1563, point 4). An optional `user` field keeps its documented rule: the reference is cleared and the row stays.

### Out of Scope

- A reminder to those who have not answered: an automation over the same table (a schedule listing rows with an empty `answered_at`), DEC-1483.
- Gating the form by a `group:` entry: the form access gate does not admit groups yet.
- A list of assignees or addresses in the configuration.

### Implementation References

- **Form trigger and `trigger.user`**: `src/domain/models/app/automations/trigger/auth-form-triggers.docs.md`
- **Record update by filter**: `src/domain/models/app/automations/actions/record/update.ts`
- **Form access gate**: `src/domain/models/app/forms/access.ts`
- **Erasure of app tables**: `src/infrastructure/database/account-purge-authorship.ts`
