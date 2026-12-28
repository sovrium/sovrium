# Personal Data in Outside Tables

> Put a person's rows held in an outside PostgreSQL table into her data export, and delete or blank them when her account is erased.

Use when the person asks: "include the newsletter rows in a user's data export", "erase her rows in our old database too when she deletes her account", "make the outside table GDPR compliant", "anonymise her rows instead of deleting them".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: OPS_DB_HOST }, { key: OPS_DB_USER }, { key: OPS_DB_PASSWORD }]
connections:
  - {
      name: ops-db,
      type: postgres,
      props:
        {
          host: $env.OPS_DB_HOST,
          database: operations,
          username: $env.OPS_DB_USER,
          password: $env.OPS_DB_PASSWORD,
        },
    }
tables:
  - name: subscribers
    source:
      connection: ops-db
      table: marketing.subscribers
      primaryKey: subscriber_id
      write: [update] # anonymise needs update; delete needs delete
      personalData: { userField: email, erasure: anonymise } # the field holding her verified email
    fields: [{ id: 1, name: subscriber_id, type: integer }, { id: 2, name: email, type: email }]
```

## Constraints on matching and export

- Her rows hold her verified email in `userField`. Matching ignores capitals: index `lower(<email column>)` to keep it fast.
- Without `personalData`, her export names the table as held elsewhere, and those rows are the database operator's to handle.
- Her export names every outside table that declares `personalData`, and the others her role may read. It carries her rows whatever her role and row rules allow, minus the fields her own field rules withhold, which an administrator's export of her keeps. A write-only field is in neither.
- Require email verification at sign-up (`requireEmailVerification`) to make every account's rows reachable.
- An address counts as verified through a verification email, an accepted invitation, a sign-in link or code, or an identity provider that vouches for it. A changed address counts once confirmed.
- Before verification, each `personalData` table in her export says `recordsWithheld: address-not-verified`, and erasure leaves outside rows in place, recording `account.erasure_elsewhere_skipped`.

## Constraints on erasure

- `erasure: delete` deletes the rows; the source must declare the `delete` write.
- `anonymise` sets every mapped column but the key to `NULL`; the source must declare the `update` write. Every mapped column must accept an empty value, or the start is refused, naming the table and column. Unmapped columns are untouched.
- Her account is erased only once all her rows are. When the source fails, the account is kept, the audit log records `account.erasure_deferred`, and the next sweep retries. Thirty days late, it logs an error daily and records `account.erasure_overdue` once.
- An erasure at once (a mailed link, an administrator's Delete account) follows the same rule, but answers `503` and defers nothing: ask again. One slower than its request goes on after the answer: **Deleting an Account at Once**.
- An erasure reads 1,000 rows per statement.

## Prove it live

Export a verified account's data: the export lists her `subscribers` rows. Erase her account: `GET /api/tables/subscribers/records` as an admin shows her rows with every field but `subscriber_id` empty.
