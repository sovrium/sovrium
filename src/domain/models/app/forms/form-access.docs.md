# Form Access Control

> Who may open a form and post to it, and why a role-restricted form answers 404 rather than 403.

A form is public by default. `access.require` limits who may open it and post to it: `all`, `authenticated`, or a list of roles.

```yaml
forms:
  - id: 2
    name: member-survey
    title: Member Survey
    submitTo: { table: survey_responses }
    access:
      require: authenticated
    fields:
      - { kind: standalone, name: rating, inputType: rating, required: true }
```

<!-- sovrium:options FormAccessSchema -->

A role list may name a group with a `group:` prefix: `['admin', 'group:partners']`. A list naming `admin` also admits the app's highest role when its level reaches 80. A list without `admin` stays closed to administrators.

## What a denied submitter gets

| `require`        | Anonymous visitor       | Signed in, wrong role | Signed in, right role |
| ---------------- | ----------------------- | --------------------- | --------------------- |
| omitted or `all` | Allowed                 | Allowed               | Allowed               |
| `authenticated`  | `401`, sign-in required | Allowed               | Allowed               |
| a role list      | `404`                   | `404`                 | Allowed               |

A role gate answers `404`, never `403`, so an outsider cannot find your internal forms by guessing names. An unexpected `404` on a form you configured usually means the signed-in user lacks the role.

`redirectTo` sends a signed-out visitor to sign in instead, with the form's address as the `redirect` return path. A signed-in visitor without the role still gets `404`.

:::details When a `$user` reference is empty or refused

- A user reference in the prefill map stays empty on a public form, since there is no session. Set `require: authenticated`.
- A per-field default referencing the user on a public form is refused at load, naming the form and the field.

:::

## A shared password

`access.password` puts one password in front of a form, for people the app has no accounts for. Write it as `$env.NAME`, a variable the app declares in `env` with no `default`. The right password opens that form for seven days; changing the variable locks everyone out until they type the new one.

:::details When the password prompt refuses or locks

- Ten wrong passwords from one address in fifteen minutes lock the prompt for a while. The count is per server process, and everyone behind one shared connection shares it.
- A variable left unset, empty or blank keeps the form shut. Set it.
- A page placing a password-protected form with `formRef` is refused at load. Link to the form instead.
- A page with its own `access.password` that shows a table everyone, or any signed-in account, may read is refused. The password guards the page, not the records.

:::

## Limited to email domains

`access.emailDomains` admits only signed-in accounts whose confirmed address is in one of up to 50 domains. Matching is exact, so a subdomain is another domain.

```yaml
access:
  require: authenticated
  emailDomains: [atelier-marceau.fr, marceau-studio.com]
  redirectTo: /sign-in
```

An account outside the domains, an admin's included, gets the same `404` as an unknown form. A page placing the form draws without it.

:::details When email domains are refused or do not admit someone

- `emailDomains` needs `require` to ask for a sign-in. On a form everyone may open, it is refused at load.
- An unconfirmed address is outside every domain until it is confirmed.
- A page limited to domains that shows a table everyone, or any signed-in account, may read is refused, naming the page and the table.
- To admit named people, use a role or a group, never a list of addresses.

:::

## Limited by country

`countries` admits (`allow`) or refuses (`block`) a visitor by the country of their address, as ISO 3166-1 alpha-2 codes in capitals. The operator names a MaxMind-format database in `GEOIP_DATABASE`, such as the free GeoLite2 Country file.

```yaml
forms:
  - name: summer-volunteers
    access:
      require: all
      countries:
        allow: [GB, FR]
```

<!-- sovrium:options AccessCountriesSchema -->

A refused visitor gets what an unknown form returns, and nothing they sent is stored. The country is never recorded.

:::details When a country rule refuses everyone, or is refused

- `GEOIP_DATABASE` unset, missing or unreadable: every form with a country rule answers as unknown, and the server warns, naming the variable and the forms.
- Behind a proxy, set `TRUSTED_PROXY_HOPS` (or `TRUSTED_CLIENT_IP_HEADER`). Without it, a request carrying `X-Forwarded-For`, `Forwarded`, `X-Real-IP` or `CF-Connecting-IP` finds the form closed.
- A database covering only IPv4 refuses every IPv6 visitor. GeoLite2 Country covers both.
- An address in no country passes `block` and fails `allow`. An unreadable one, or an automation calling the app, fails both. Write records with a record action instead.
- `GB`, never `UK`; `EU` is not a country; `XK` is accepted. Any other code, or both `allow` and `block`, is refused at load.
- A page placing the form with `formRef` is refused at load. Link to the form instead.
- A VPN or a proxy changes the country seen.

:::

## Access that ends on a date

`expires` ends a role's access from a given day (midnight UTC, unless you write an offset). An account admitted by another role of `require` keeps its access. Answers already given stay stored.

```yaml
access:
  require: [member, contractor]
  expires:
    - { role: contractor, on: 2026-09-30 }
```

:::details When `expires` is refused

- `require` must be a list of roles. A role it does not list, a role named twice, or an impossible date (`2026-02-31`) is refused at load.

:::

## Assigning a form to people and following who answered

Keep the people in a table, one row per assignment. The form admits their role, an automation stamps the submitter's own row, and a page only the organiser opens lists who has answered.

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
pages:
  - name: follow-up
    path: /follow-up
    access: { require: [admin] }
    components:
      - type: list
        props: { id: not-answered }
        dataSource:
          table: assignments
          filter:
            - { field: person, operator: isNotEmpty }
            - { field: answered_at, operator: isEmpty }
        children: [{ type: text, element: p, content: $record.person }]
      - type: list
        props: { id: answered }
        dataSource:
          table: assignments
          filter:
            - { field: person, operator: isNotEmpty }
            - { field: answered_at, operator: isNotEmpty }
        children: [{ type: text, element: p, content: $record.person }]
```

The stamp targets `{{trigger.user.id}}`, so a submission marks only its submitter's row. Do not give assignees an update grant: they could mark themselves answered. To remind people, run a scheduled automation over rows whose `answered_at` is empty.

## Embedded forms

A form placed on a page keeps its gate. If its role or password denies the session, the whole page answers `404`; email domains are the exception. A signed-in reader sees an embedded public form only when the bound table lets them create a record.

With a session, the submission records the user id and fills the created-by column. A public submission stamps it `system`.
