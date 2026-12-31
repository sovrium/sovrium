# Opening a Bundle

> Turn an archive written by `sovrium bundle` back into a project you edit: from a link, a `file:` URL or a path on disk, checked from end to end before a single file is written.

Use when the person asks: "open the CRM starter someone sent me", "turn this .tar.gz back into a project I can change", "start from the archive I downloaded".

## Operation

The project goes in a directory that is missing or empty. The archive is read once.

```bash
sovrium init --from-bundle https://example.com/starters/crm.tar.gz ./crm
sovrium init --from-bundle ./downloads/crm.tar.gz ./crm
sovrium init --from-bundle file:///home/me/downloads/crm.tar.gz ./crm
```

- An `https:` address is followed through at most five redirects. Each hop must be `https` and must not lead to a private, loopback or link-local host. A `file:` URL or local path is read from disk.
- A `.yaml`, `.yml` or `.json` address is a config document: use `--from-url` for it (**Forking a Published Config**).
- Who signed it, `--inspect` and `--expect-sha256`: **Checking a Bundle Before Opening It** ([cli-init-bundle-trust](/en/docs/cli-init-bundle-trust)). Loading its demo data: **Opening a Bundle With Its Demo Data** ([cli-init-bundle-demo-data](/en/docs/cli-init-bundle-demo-data)).

## What you get

- The validated config becomes `app.yaml` and the files it lists: one for each table, page, form or automation (`config/tables/contacts.yaml`), and `config/auth.yaml`, `config/design.yaml` and `config/languages.yaml`. It is the same app, in the files every app has, whatever files it was made in. They are generated from the bundled config, so the original comments are gone.
- `public/` and `seed/` land as `public/` and `seed/`; the files the config declares under `assets` land at their declared paths.
- The `AGENTS.md`, `CLAUDE.md`, `PRODUCT.md` and `PROMPT.md` it carries land at the root, byte for byte.
- The usual `.gitignore`, `.env.example`, agent skills, `.mcp.json` and, where the bundle carries none, `AGENTS.md`, `CLAUDE.md` and `PRODUCT.md` are added, as with every `sovrium init`.
- An environment file (`.env`, or any name starting with `.env.` other than `.env.example`, `.env.sample` and `.env.template`) is never written, in any folder: the output names each one left out. Write your own `.env`.
- A `.sovrium` folder is never written, in any folder: put example rows in `seed/`. In a folder `SOVRIUM_DATA_DIR` names inside the project, and at the place `DATABASE_URL` names there, only a server's own files are left out; everything else is written.
- A version control folder (`.git`, `.hg`) is never written: the output names it. Start your own history in the project.
- Read the project before you start it or open it in an editor or an AI tool (**Project Commands**).
- Beside it lands `.sovrium-template.json`, which you commit. `host` is the final download host only, never a path or query that could hold a token; a bundle from disk records no `host`.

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

## Constraints

Each refusal exits `1` before anything is written, and leaves nothing behind.

- `--from-bundle` or `--expect-sha256` with no value: `--from-bundle was given no archive`. Give the value: a variable was often not set.
- An archive over 25 MiB compressed, counted while downloading, or one that inflates past 100 MiB.
- A file that differs from the manifest in size or sha256, a config whose hash differs, or a file the manifest does not list.
- A path that could leave the project: absolute, with a `..`, `.` or empty segment, a backslash or a NUL. Also two names that differ only by letter case or accent encoding.
- Anything but a regular file: a symbolic or hard link, a device, a named pipe.
- TypeScript (`.ts`, `.tsx`, `.mts`, `.cts`) anywhere.
- An executable: an execute bit, a native program (ELF, Mach-O, PE) or a `#!` line.
- A file the bundle carries at a place where the config is written, such as `config/tables/contacts.yaml`.
- A config the schema rejects, reported without echoing the bundle's values.
- A bundle made by a newer Sovrium: update Sovrium.
- Directory entries create nothing by themselves. JavaScript under `public/` is allowed. No file is written with an execute, setuid or setgid bit.

## Prove it live

`./crm/app.yaml` and `./crm/.sovrium-template.json` exist, and `sovrium validate` in `./crm` passes.
