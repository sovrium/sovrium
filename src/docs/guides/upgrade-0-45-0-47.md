# Upgrade to 0.45 and 0.47: link tables and signatures

> What to change when a Sovrium app moves to 0.47 (signatures written by the server) or to 0.45 (one link table per many-to-many field).

Use when the person asks: "since 0.47 my API can't write the signature field", "the server refuses to start without SIGNATURE_OTP_SECRET", "after 0.45 my many-to-many field shows links that don't belong".

## Operation

No operation ships for this yet: edit the config or the client as below. Start the new version against a copy of the data first.

```bash
sovrium backup app.yaml --output /backups/pre-0.45.tar.gz
sovrium validate app.yaml
```

## Upgrading from 0.46 to 0.47: signatures

Signatures are now written by the server. From 0.46.0 or 0.46.1, read the 0.46.2 lines too.

- An API client can no longer write a `signature` field. Post to `POST /api/tables/{table}/records/{id}/signatures/{field}` instead.
- `SIGNATURE_OTP_SECRET` is required once a signing flow declares `verify`. Without it the server refuses to start.
- A `signature` field naming a bucket the app does not declare is refused (since 0.46.2). Declare the bucket, or omit `bucket`.
- A batch update, an upsert or an import that changes a stored signature is refused (since 0.46.2).

## Upgrading from 0.44 to 0.45: link tables

Many-to-many fields that point at the same table get a link table each. After the first start:

- Each such field now holds every link the fields shared. Review the links the start reports, and remove those that do not belong.
- A SQL view reading the shared link table finds nothing. Point it at `<table>_<related>_<field>`.
- Name pairs with `reciprocalField` where two tables carry several many-to-many fields.
- On SQLite, a formula calling `date_add`, `string_to_array` or `array_to_string` stops the start, which `validate` does not catch. Start the new version against a copy first.

## Prove it live

After the first start of 0.45, the start's report lists the links each field gained; with 0.47, a signature posted to the signatures endpoint appears on the record.
