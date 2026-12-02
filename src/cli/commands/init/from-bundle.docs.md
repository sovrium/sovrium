# Opening a Bundle

> Turn an archive written by `sovrium bundle` back into a project you edit: from a link, a `file:` URL or a path on disk, checked from end to end before a single file is written.

`sovrium init --from-bundle` opens an archive as a new project, in a directory that is missing or empty. It reads the archive once; nothing fetches it again.

```bash
sovrium init --from-bundle https://example.com/starters/crm.tar.gz ./crm
sovrium init --from-bundle ./downloads/crm.tar.gz ./crm
sovrium init --from-bundle file:///home/me/downloads/crm.tar.gz ./crm
```

## What you get

| In the bundle                                | In the project                          |
| -------------------------------------------- | --------------------------------------- |
| The validated config                         | `app.yaml`                              |
| `public/` and `seed/`                        | `public/` and `seed/`                   |
| The files the config declares under `assets` | At their declared paths                 |
| The `CLAUDE.md` and `PROMPT.md` it carries   | `CLAUDE.md` and `PROMPT.md` at the root |

`app.yaml` is generated from the bundled config, so the original comments are gone. The usual `.gitignore`, `.env.example` and agent skills are added, as with every `sovrium init`. Beside it lands `.sovrium-template.json`, which you commit:

```json
{
  "name": "crm",
  "host": "example.com",
  "sha256": "119d9c2fd8fe2c418f7425f506aef1b4438b4eb4f1b76b721a42084ea6284c6a",
  "manifestSha256": "9a538c4891381b15f5c4055b088aad747ae8dbe9bf1e03c129235a40a16f1664",
  "verdict": "verified",
  "importedAt": "2026-10-25T21:23:12.085Z"
}
```

`host` is the final download host only, never a path or query that could hold a token. A bundle from disk records no `host`.

## Where it can come from

An `https:` address is followed through at most five redirects. Each hop must be `https` and must not lead to a private, loopback or link-local host. A `file:` URL or local path is read from disk. A `.yaml`, `.yml` or `.json` address is a config document: use `--from-url` for it.

## Who published it

The binary carries the public keys of the publishers it trusts, and prints the verdict before creating the project:

| The bundle carries                               | Verdict                | What happens                    |
| ------------------------------------------------ | ---------------------- | ------------------------------- |
| A signature by a trusted key, which checks out   | **Verified publisher** | Imports, and says who signed it |
| No signature                                     | **Unverified**         | Imports, with a warning         |
| A signature by a key this binary does not know   | **Unverified**         | Imports, with a warning         |
| A signature by a trusted key that does not check | **Refused**            | Nothing is written              |

The verdict says who published the bundle, not whether it is safe; every bundle goes through every check. An unreadable signature file is refused too. When the config has an automation `code` step, which runs TypeScript on every trigger, the line under the verdict names each automation and step. Read them before you start the project.

:::details What is refused

Each refusal exits 1 before anything is written, and leaves nothing behind.

- **An archive over 25 MiB compressed**, counted while downloading, or one that inflates past 100 MiB.
- **A file that differs from the manifest** in size or sha256, a config whose hash differs, or a file the manifest does not list.
- **A path that could leave the project**: absolute, with a `..`, `.` or empty segment, a backslash or a NUL. Also two names that differ only by letter case or accent encoding.
- **Anything but a regular file**: a symbolic or hard link, a device, a named pipe.
- **TypeScript** (`.ts`, `.tsx`, `.mts`, `.cts`) anywhere.
- **An executable**: an execute bit, a native program (ELF, Mach-O, PE) or a `#!` line.
- **A config the schema rejects**, reported without echoing the bundle's values.
- **A bundle made by a newer Sovrium.** Update Sovrium.

Directory entries create nothing by themselves. JavaScript under `public/` is allowed. No file is written with an execute, setuid or setgid bit.

:::

## Look before you import: `--inspect`

```console
$ sovrium init --from-bundle https://example.com/s/crm --inspect --json
{"host":"example.com","name":"crm","size":184233,"sha256":"…","verdict":"verified","containsDemoData":true,"containsCode":[{"automation":"on-new-lead","step":"postToSlack"}],"file":"/tmp/sovrium-bundle-x1Yz/crm.tar.gz"}
```

`--inspect` runs every check, writes no project, and prints one JSON object. `host` is `null` for a file on disk, `size` is compressed bytes, and `containsCode` lists every step that runs code. `file` is the downloaded archive, kept in its own temporary directory. A refused bundle prints `{"verdict":"refused","reason":"…"}` and exits 1.

## Pin the bytes: `--expect-sha256`

```bash
sovrium init --from-bundle /tmp/sovrium-bundle-x1Yz/crm.tar.gz ./crm --expect-sha256 119d9c2f…
```

Inspect, get approval, then import the kept file pinned to the inspected sha256. A different archive is refused, and nothing is downloaded twice.

## First run: `--with-demo-data`

```console
$ SOVRIUM_DATA_DIR=~/.sovrium-data/crm sovrium init --from-bundle ./downloads/crm.tar.gz ./crm --with-demo-data
…
Demo data loaded from seed/.
Created admin admin@localhost.sovrium. Its password is printed once below, and stored nowhere but as a hash.
{"email":"admin@localhost.sovrium","password":"q3V…"}
```

This creates the admin `admin@localhost.sovrium` and loads the bundle's demo data. The random password is printed once, as the last line of standard output. Reset it later with `sovrium admin reset-password admin@localhost.sovrium`.

The data goes into `SOVRIUM_DATA_DIR`, else the project's own `.sovrium/`. A bundle with no `seed/` creates the admin only. An app with no `auth` gets its data and no admin.

:::details When `--with-demo-data` refuses or fails

- **The data directory already holds a database.** Refused before anything is written; the database is untouched.
- **`DATABASE_URL` is set.** Refused, since the import cannot tell that database is empty. Use `sovrium seed` instead.
- **The demo data cannot be loaded.** The error is printed and the command exits 1, after the admin's password, since that account exists.

:::
