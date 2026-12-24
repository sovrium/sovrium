# Opening a Bundle With Its Demo Data

> Open a bundle and, in the same step, create its first admin and load the demo records it carries, ready to sign in.

Use when the person asks: "open the starter with its sample data", "I want to see the CRM filled with examples", "give me an admin account to try it".

## Operation

```console
$ SOVRIUM_DATA_DIR=~/.sovrium-data/crm sovrium init --from-bundle ./downloads/crm.tar.gz ./crm --with-demo-data
…
Demo data loaded from seed/.
Created admin admin@localhost.sovrium. Its password is printed once below, and stored nowhere but as a hash.
{"email":"admin@localhost.sovrium","password":"q3V…"}
```

- This creates the admin `admin@localhost.sovrium` and loads the bundle's demo data.
- The random password is printed once, as the last line of standard output. Reset it later with `sovrium admin reset-password admin@localhost.sovrium`.
- The data goes into `SOVRIUM_DATA_DIR`, else the project's own `.sovrium/`.
- A bundle with no `seed/` creates the admin only. An app with no `auth` gets its data and no admin.
- Every check of **Opening a Bundle** ([cli-init-from-bundle](/en/docs/cli-init-from-bundle)) runs first.

## Constraints

- The data directory already holds a database: refused before anything is written; the database is untouched.
- `DATABASE_URL` is set: refused, since the import cannot tell that database is empty. Use `sovrium seed` instead.
- The demo data cannot be loaded: the error is printed and the command exits `1`, after the admin's password, since that account exists.

## Prove it live

With the same `SOVRIUM_DATA_DIR`, run `sovrium start` in `./crm`, then sign in with the printed email and password: the tables show the bundle's demo records.
