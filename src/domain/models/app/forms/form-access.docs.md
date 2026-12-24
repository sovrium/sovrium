# Form Access Control

> Who may open a form and post to it, and why a role-restricted form answers 404 rather than 403.

Use when the person asks: "only members can fill in the survey", "send people to sign in before the form", "the partners group should see this form", "why does my form say not found?".

## Operation

`add_page` with `pattern: form` and `who: signed-in` makes a form page only signed-in people reach:

```bash
sovrium op add_page --json '{"pattern": "form", "entity": "Survey responses", "who": "signed-in"}'
```

A role list or `redirectTo` has no operation yet: edit the config.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
tables:
  - name: survey_responses
    fields: [{ id: 1, name: rating, type: rating }]
forms:
  - id: 2
    name: member-survey
    title: Member Survey
    submitTo: { table: survey_responses }
    access:
      require: authenticated # all (default), authenticated, or roles such as [admin, 'group:partners']
      redirectTo: /login # a signed-out visitor signs in, then returns here
    fields: [{ kind: table-field, column: rating, required: true }]
```

<!-- sovrium:options FormAccessSchema -->

## Constraints

- A form is public by default.
- `require: authenticated` answers a signed-out visitor `401`, sign-in required. A role list answers `404` to a signed-out visitor and to a signed-in person without the role, never `403`, so an outsider cannot find internal forms by guessing names.
- An unexpected `404` on a configured form usually means the signed-in person lacks the role.
- A role list may name a group with a `group:` prefix. A list naming `admin` also admits the app's highest role when its level reaches 80; a list without `admin` stays closed to administrators.
- `redirectTo` sends a signed-out visitor to sign in with the form's address as the `redirect` return path. A signed-in visitor without the role still gets `404`.
- A user reference in `prefill` stays empty on a public form, since there is no session. Set `require: authenticated`.
- Refused at load, naming the form and the field: a per-field default referencing the user on a public form.
- A form placed on a page keeps its gate: if its role or password denies the session, the whole page answers `404` (email domains are the exception). A signed-in reader sees an embedded public form only when the bound table lets her create a record.
- With a session, the submission records the user id and fills the created-by column; a public submission stamps it `system`.
- Passwords, email domains, countries and end dates: **Form Access Limits**.

## Prove it live

Open `/forms/member-survey` signed out: it sends you to `/login`, and back to the form after signing in.
