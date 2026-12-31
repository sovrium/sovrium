# Security Model: Limits

> What the security model does not do: one instance serves one app, an app without sign-in has one anonymous caller, row rules compare values, and ids can be guessed.

Use when the person asks: "can I host two clients on one instance?", "my app has no login, who sees what?", "can I write any rule I want?", "we used database row-level security before".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: events
    fields:
      - { id: 1, name: title, type: single-line-text }
    permissions: { read: all } # without auth, the only operation a visitor holds
```

## Constraints on instances and anonymous callers

- An instance serves one app from one database. To keep several customers apart in it, declare `auth.organizations` (**Organizations**): each record belongs to one of them, and anything else answers `404`. Without it the app is one organisation. Two apps, or a customer who needs a database of her own, take one instance each.
- Inside one organisation, row rules and assignments separate people: a client portal where each customer sees only their own tickets is the common case.
- With no `auth` block, every visitor is the same anonymous caller. She holds exactly the operations a table declares with `all`. A table with no `permissions`, or with `authenticated` or roles, answers her `404` on every door, static export included.
- Field `read` rules hold for her too: a field is served and named on a page when its `read` is `all` or it declares none. A field she may write and not read is named only by a form or a button written to fill it in. A write-only field is never returned.
- Rebuilding the knowledge index answers `404`, since nobody can be an administrator.
- An operator console mounted into the app uses the host app's sign-in and tables.

## Limits

- Row rules compare a field with a value (`eq`, `neq`, `in`, `contains`, combined with `and` and `or`), on the table's own fields or one many-to-one relationship away. Arbitrary logic is not expressible.
- Record ids count up and can be guessed. The `404` hides whether a row exists, not the id.
- With `auth.allowSignUp: true`, sign-up reveals whether an address has an account. Closed sign-up, the default, does not. Password reset, sign-in link and sign-in code requests answer known and unknown addresses alike, in the same time.
- Automations nobody started, outgoing webhooks and scheduled jobs read whatever their config names.
- The operator console is admin-only and offers only the writes the config grants, but an admin sees every row it shows.

## Coming from database row-level security

On stacks where clients connect to the database directly, an owner-only rule is a database policy (`CREATE POLICY owner_only … USING (created_by = current_user_id())`). In Sovrium no client connects to the database, so the rule lives in your config, under version control, and `sovrium validate` refuses one it cannot evaluate. There is one enforcement layer, shared by every door. A tool that connects to the database directly is not restricted by it.

## Prove it live

On an app with no `auth` block, a visitor reads the records of `events`, and a table with no `permissions` answers her `404`.
