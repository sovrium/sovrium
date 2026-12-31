# Seeding Accounts, Comments and Files

> Seed the sign-in accounts, pending invitations, authors, original creation dates, comment threads and attached files of a demo app with `sovrium seed`.

Use when the person asks: "create demo users with their roles", "invite a colleague in the sample data", "add a conversation on this order", "add the logos to the sample companies", "keep the dates my old records were created".

## Operation

No operation ships for this: the person's AI writes `seed/users.yaml` and `seed/comments.yaml` beside the table files, then runs `sovrium seed` (see **Seeding Data**):

```yaml
# seed/users.yaml
users:
  - { email: ines@northwind.example, name: Inès Moreau, role: admin }
  - {
      email: chloe@northwind.example,
      name: Chloé Petit,
      role: member,
      invited: true,
      invitedBy: ines@northwind.example,
    }
```

```console
$ sovrium seed --as ines@northwind.example
accounts: created 1, invited 1, 0 already present
invitation: chloe@northwind.example → /join?token=…
```

## Accounts

- Rows are written by `system`. `--as <email>` writes the run as that account, which must exist or be listed in `seed/users.yaml`.
- `seed/users.yaml` creates sign-in accounts first, as `sovrium admin create` does, in every run. Each takes `email`, `name`, `role` and `password`, else `SOVRIUM_SEED_PASSWORD`. Existing accounts are left unchanged.
- `unclaimed: true` creates an account with no credential, claimed later by password reset or invitation.
- A `user` field takes `'@user:<email>'`. `grants` give access to `auth.scopeTables` records: see [Seeding grants](/en/docs/auth-assignments#seeding-grants).
- `invited: true` seeds a pending invitation instead, with `invitedBy` naming an existing, signed-up sender. No email is sent; the run prints the link once, starting with `BASE_URL` when set. The token is never stored in a file. A replay keeps the invitation; renew a lapsed one with **Resend** in the console.

## Original creation dates

```yaml
mergeOn: [code]
records:
  - key: printemps
    fields: { code: recj4t7RWB2FN5Kd3, created_at: '2023-03-14T12:00:00Z' }
```

- `created_at` and `autonumber` values are written on insert only.
- A record keeps the `autonumber` its file gives it. One without takes the next after the highest, in file order. A number already taken is refused.
- `created_by: '@user:<email>'` names the row's author on insert, whatever `--as` says.
- Without `created_at`, a row is created now, or at the `SOVRIUM_DEV_CLOCK` instant.

## Comment threads

`seed/comments.yaml` is written after every table, so any seeded record can carry a thread:

```yaml
comments:
  - record: '@orders.ord-1043'
    thread:
      - content: Can this ship before Friday?
        author: '@user:camille@shop.example'
        at: '{{today-2d}}'
        replies:
          - { content: 'Yes, it leaves on Thursday.', author: '@user:ines@shop.example' }
```

- `record` names a record a seed file lists, as `'@<table>.<key>'`. `content` is 1 to 10,000 characters.
- `author` names an account, as a `user` field does. Left out, the comment is the app's, shown under its name.
- `at` takes a relative date or an ISO 8601 instant. Left out, it is the run's own instant, and comments keep the order they are listed in.
- `replies` go one level deep.
- A record that already holds a comment, even a deleted one, keeps its thread as it is in every mode, so a replay never writes a comment twice. Seeding sends no notification.

## Attachments

Put files in `seed/assets/` and reference them as `'@asset:northwind-logo.avif'`. A `multiple-attachments` field takes a list. One folder level is allowed (`'@asset:wall/photo.png'`). Files go into the field's bucket. An unchanged file keeps its stored key on `upsert`.

## Prove it live

The run prints `accounts: created …`; Inès signs in with her seeded password and sees the thread on order `ord-1043`.
