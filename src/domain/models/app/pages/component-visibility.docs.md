# Showing a Component to Some Readers

> Keep a component for some readers with `visibility`: by role, group, sign-in state, account field, data, address, or a power such as inviting members.

Use when the person asks: "only admins see the salary calendar", "show the Invite button only to people who can invite", "show a sign-up link to visitors only", "tell members they can't invite".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] }
pages:
  - name: team
    path: /team
    components:
      - { type: text, content: Salary review calendar, visibility: { roles: [admin] } }
      - type: text
        content: Two-step verification is on.
        visibility: { condition: { field: $user.twoFactorEnabled, operator: eq, value: true } }
      - type: button
        content: Invite a member
        visibility: { capability: administer-accounts }
      - type: text
        content: You can view members but not invite them.
        visibility: { unlessCapability: administer-accounts, when: authenticated }
```

## Constraints

- A component left out is absent from the HTML with everything inside it, not hidden. That holds at any depth: a breakpoint's `responsive` children, named slots (`header`, `footer`, `action`, `actions`, `media`), a gallery's or board's card template, what a `specimen` draws.
- In a card template, `visibility.record` is judged per card. Inside `tabs`, a withheld body takes its tab with it.
- `roles` lists roles or `group:<name>` entries. Unlike `access`, an admin passes only a list naming `admin`.
- `when` is `authenticated` or `unauthenticated`.
- `condition` compares a field of the reader's account by `eq` or `neq`, keeping its type: `'true'` is not `true`.
- `capability` keeps a component for callers who hold a power; `unlessCapability` for those who do not. `admin-console` reaches the operator console; `administer-accounts` creates, bans and re-roles users; `edit-operations` retries runs, pauses automations and edits links. A grid's action column takes the same keys. With `auth.passkeys.requireForAdmin` on, an administrator holds these powers only in a session opened with a passkey.
- Refused at startup: a power outside those three; the same power in `capability` and `unlessCapability`; `capability` on a grid's field column (hide a field with the table's field permissions).
- An anonymous visitor holds no power.
- To gate on what the app declares or can run: **Components That Depend on the App's Setup**.

## Constraints on data and address gates

- `visibility.data: { table, filter, exists }` keeps a component while a record of `table` matches `filter` (`exists: true`, the default), or while none does (`exists: false`). Example: show "Ask for a seat" while `seats_left` is `gt` `0`.
- `filter` is written as a `dataSource.filter`, joined with AND; values may be `$currentUser.id`, `$param.<name>` or a relative date. Without `filter`, every record the reader may read counts.
- The gate asks as the reader: her table, row and field permissions apply, so a hidden record is never counted.
- It fails closed: when she may not ask (table closed, field hidden, `$currentUser` asked of a visitor) or the read fails, the component is left out in both polarities. The page still answers `200`.
- Refused at load, naming it: an undeclared table, a filter field the table lacks, a `$record.*` value.
- `visibility.query: { name, eq }` keeps a component while a declared `query` property holds that value, so two tabs over one path show two bodies.

## Prove it live

Signed in as a `member`, `/team` shows "You can view members but not invite them." and no Invite button; as an `admin`, the opposite.
