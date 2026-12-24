# Check and Sign Out of a Sovrium Cloud

> See which cloud this machine is signed in to, sign out, or give the CLI a key through the environment so nothing is written to disk.

Use when the person asks: "am I still signed in to the cloud?", "sign this laptop out", "our CI should deploy without saving a key", "the CLI says my credentials file is unsafe".

## Operation

```console
$ sovrium login --status
Signed in to https://cloud.sovrium.com
  Key id   KDkcNRCCGxbhGFgw5g4WEUa6ZAkLNmXX
  Since    2026-10-08
  Key from /home/kofi/.sovrium/credentials.json
```

```bash
sovrium login --logout   # revoke the key and forget it
```

- `--status` makes no network call and never prints the key. It exits `1` when the machine is not signed in.
- `--logout` revokes the key on the cloud, then deletes the file. If the cloud refuses for another reason than an already revoked key, the file stays so you can retry.
- To sign in: **Sign In to a Sovrium Cloud** ([login](/en/docs/login)).

## What it stores

One file, `~/.sovrium/credentials.json`, readable by you alone (`0600`):

```json
{
  "host": "https://cloud.sovrium.com",
  "apiKey": "…",
  "keyId": "KDkcNRCCGxbhGFgw5g4WEUa6ZAkLNmXX",
  "createdAt": "2026-10-08T09:15:00.000Z"
}
```

- A machine holds one sign-in; signing in again replaces it.

## A key from the environment

- `SOVRIUM_API_KEY` takes precedence over the file, so a CI job writes nothing to disk.
- The key goes only to the cloud in `SOVRIUM_HOST`, or `https://cloud.sovrium.com` when unset.
- `--status` then prints `Key from SOVRIUM_API_KEY`.

## Constraints

- A credentials file other users can read is refused by every command, which prints the `chmod 600` that fixes it.
- `--logout` refuses a key from `SOVRIUM_API_KEY`: unset the variable instead.

## Prove it live

After `sovrium login --logout`, `sovrium login --status` exits `1` and `~/.sovrium/credentials.json` is gone.
