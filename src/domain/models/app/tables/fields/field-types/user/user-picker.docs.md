# People Pickers and Candidates

> Limit who a people field may hold to some roles, and what the people picker and its directory show.

Use when the person asks: "only engineers can be the lead", "the assignee must be a manager", "why can't I pick this person?", "the people list is empty".

## Operation

No operation ships for this yet: edit the config below.

## Config

`candidates` names the roles whose accounts a `user` field may hold:

```yaml
auth:
  strategies: [{ type: emailAndPassword }]
  roles: [{ name: engineer }]
tables:
  - name: projects
    fields:
      - { id: 1, name: lead_engineer, type: user, candidates: { roles: [admin, engineer] } }
```

## Constraints

- The picker offers only candidates, in a form and in a grid. Banned and deactivated accounts are never offered, with or without `candidates`, and cannot be newly named.
- Refused with `400` naming the field, nothing written: a write naming anyone else, on every road (the API, a form, an automation). It binds administrators too.
- A record already naming someone who is no longer a candidate keeps her and shows her name. Saving it unchanged is accepted; naming her anew is refused.
- A list naming one outsider is refused whole. A list keeping a held person while adding a candidate is accepted.
- Refused by `sovrium validate`, naming table, field and role: a role the app does not have, built in or under `auth.roles`.
- A people field opens from a button naming the field and the people it holds: type to search, Enter to pick, Escape to close.
- The picker reads `GET /api/users/directory`: people by name and avatar, never email, never an agent.
- The directory answers a signed-in person only when the app gives her a reason to pick: a `user` field she may write on a table she may create or update in, presence shown to her role (**Presence**), or a page listing the directory. Otherwise `404`. Not signed in: `401`.
- Refused with `400` naming the limit: a search `q` over 200 characters, a `filter` over 8,192, a `table` or `field` over 256.
- With `auth.scopeTables`, it lists only people sharing a scope record with her, herself included. Nobody for a person with no assignment; everyone for an admin, signed in with a passkey when `auth.passkeys.requireForAdmin` is on.
- A picker for a field with `candidates` asks `?table=<table>&field=<field>` and gets its candidates. `404` for a field she may not write, one that is not a `user` field, or a table or field the app does not have.

## Prove it live

Naming a `member` as `lead_engineer` answers `400` naming `lead_engineer`; the picker lists only admins and engineers.
