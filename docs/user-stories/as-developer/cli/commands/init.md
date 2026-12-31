# `sovrium init` — Scaffold a New Project

> **Feature Area**: CLI - Project Scaffolding
> **Command**: `sovrium init [dir] [--template <name>] [--name <appName>] [--force]`, `sovrium init --from-bundle <source> <dir> [--with-demo-data] [--expect-sha256 <hex>]`, `sovrium init --from-bundle <source> --inspect --json`
> **Source**: `src/cli/commands/init.ts`; the bundle import reuses `src/infrastructure/egress/follow-redirects.ts`, `src/domain/kernel/format/bounded-gunzip.ts`, `src/application/use-cases/server/bundle-verification.ts` and `src/domain/kernel/identity/ed25519.ts`
> **Decision**: ADR-036 amendment A1, DEC-957
> **E2E Specs**: `specs/cli/init-command.spec.ts`
> **Canonical Story**: [Init Command](../init-command.md) (`US-CLI-INIT-COMMAND`)

---

## US-CLI-COMMANDS-INIT: `sovrium init` Command Surface

**As a** developer starting a new Sovrium project,
**I want to** run `sovrium init my-app --template blog` to create a working `app.yaml` and `CLAUDE.md` in one step,
**so that** I can go from zero to a runnable schema in under a minute without copy-pasting boilerplate.

### Behavior

#### Output

The `init` command writes these files into the target directory:

- `app.yaml` — the schema config, optionally populated from a named template
- `AGENTS.md` — the brief every AI client reads first, at most 2 KB (DEC-1876)
- `CLAUDE.md` — a pointer for Claude Code whose first line is `@AGENTS.md`
- `.agents/skills/` and `.claude/skills/` — the same agent skills, for every client
- `.mcp.json` — one server, `sovrium`, running `sovrium mcp --project .`
- `.gitignore` — ignores `.sovrium/` runtime data and `.env*` (additive; only if missing)
- `.env.example` — the canonical, eco-defaulted environment-variable reference (additive; only if missing)

The generated `app.yaml` is guaranteed to pass `sovrium validate`. The `.gitignore` and
`.env.example` files are additive — an existing copy is never overwritten (even under `--force`,
which governs only `app.yaml`).

#### Target directory

- No positional arg: writes into the current working directory
- Positional arg: creates the named directory and writes inside it (e.g. `sovrium init my-project`)

#### Templates

`--template <name>` copies the named template from the templates embedded in the binary. The default (no `--template`) uses the minimal "Hello world" scaffold.

#### Conflict handling

- If `app.yaml` already exists at the target, exit with an error
- `--force` overwrites existing files unconditionally

#### App name

`--name <appName>` sets the `name:` field in the generated `app.yaml`. If `--name` is not provided, the directory name is used.

#### The business brief (`PRODUCT.md`), and no design records

Every scaffold writes `PRODUCT.md`, the business brief the conversation fills: who the app is for and what it does, in fixed headings (`Platform` is `web`; `Stack` says the app is a Sovrium configuration rendered on shadcn/ui). It opens `# Product`, then the neutral marker `<!-- sovrium:product-brief 1 -->`. A template fills `Users` with the audience its `template.yaml` names, `Product Purpose` with its tagline and intro, and `Capabilities and Constraints` with its "at a glance" list; anything the configuration does not say is written as "Not recorded yet", never inferred. A project received from elsewhere (a GitHub template, `--from-url`, `--from-bundle`) gets it drawn from its config read as data: an `app.ts` that came with it is never run.

`init` writes no `DESIGN.md` and nothing under `.impeccable/` (DEC-1876): those are a design agent's records, and the design agent is an optional resource (`sovrium add impeccable`, DEC-1877), never installed by default. `PRODUCT.md` is add-only, even under `--force`, and so is a `DESIGN.md` someone wrote by hand.

#### Optional resources

`init` installs no optional resource. Its output, and `AGENTS.md`, name `sovrium add --list` once; see [add.md](./add.md).

#### Environment files stay out (DEC-2061)

A project created from somebody else's files gets no environment file from them: neither `init --template <owner>/<repo>` nor `init --from-bundle` writes a `.env`, nor any name that starts with `.env.`, in any folder and any letter case. Everything else is created, and the output names each file left out by its path, never its content. `.env.example`, `.env.sample` and `.env.template` are written as they are. A `.env` already in the folder is kept, `--force` included. `sovrium restore` follows the same rule ([backup-restore.md](./backup-restore.md)).

#### What else a source never brings (DEC-2061 Amendment 1)

- **A data directory.** `.sovrium` holds one server's database, key and kept secrets, so none is written from a template or a bundle, in any folder and any letter case. The output names it once per folder. In a folder `SOVRIUM_DATA_DIR` names inside the project, and at the place `DATABASE_URL` names there, only a server's own files are left out: the database, the key, the lock and the browser sessions. Everything else in that folder is created (DEC-2061 Amendment 2). Example rows belong in `seed/`, which `sovrium seed` loads. A data directory already in the folder is kept, `--force` included.
- **A version control folder.** `.git` and `.hg` hold settings their tool acts on without asking, so neither is written, in any folder, nor the `HEAD` file by which git knows a repository under another name. The output names each one and says why. `.gitignore` is an ordinary file (DEC-2061 Amendment 2).
- **A link.** A remote template brings regular files only: a link to a file or a folder is left out and named. A bundle that holds one is refused.

Two more things hold for a project made this way:

- **Its `.gitignore` covers the person's own files.** The template's is written as its author made it, then `.sovrium/`, `.env` and `.env.local` are added at its end when they are missing or a later line asks git to keep them. A `.gitignore` already in the folder is left as it is.
- **The output prints a source's words as text.** Control characters in an app name, a path, an automation or a step name are shown as visible escapes, on success and on refusal.

A remote template is written straight into the folder. When the copy cannot finish, `init` exits 1, names the file that stopped it and the folder, and says the files written before it are still there. A template that holds a file and a folder of one name cannot be read at all, and is refused with nothing written.

#### Read it first (DEC-2061 Amendment 2)

`init` runs nothing a source holds: it loads no config as code, starts no script and installs no dependency, `--with-demo-data` included. It writes every other file as its author made it, files that tell an editor or a tool what to run included. The output of `init` from a repository or a bundle therefore carries one line that says to read the project before starting it, installing its dependencies, or opening it in an editor or an AI tool. It is there whoever signed the source, and whether or not the project holds code.

#### Importing a bundle (`--from-bundle`)

`sovrium init --from-bundle <source> <dir>` opens an archive written by `sovrium bundle` as a NEW project someone edits. `<source>` is an `https:` URL, a `file:` URL or a local path. It is the way back from a bundle: `sovrium bundle` packs a project for a host, and `--from-bundle` unpacks one for a person. Like `--from-url`, it is a fork, not a link: fetched once, never re-fetched.

The pipeline runs in this order. Every step is a refusal point, and **nothing is written to `<dir>` before the last one**:

1. **Fetch** through the redirect guard `--from-url` uses: at most five hops, each re-checked for https and for a private, loopback or link-local target, each with a timeout. A redirect chain is the normal case (short link, then a webhook, then a signed bucket URL).
2. **Recognise a bundle**, first answer wins: the pathname of the FINAL URL (`.tar.gz`, `.tgz` is a bundle; `.yaml`, `.yml`, `.json` is a document), then the gzip magic bytes, then the `Content-Type` (`application/gzip`, `application/x-gzip`). Only the pathname is read, never the query string. A document given to `--from-bundle` is refused with a pointer to `--from-url`, and a bundle given to `--from-url` is refused with a pointer to `--from-bundle`. Something recognised as a bundle that does not gunzip is refused.
3. **Size**: at most 25 MiB compressed, counted while streaming (a `Content-Length` header is never trusted), and at most 100 MiB once inflated.
4. **Integrity**: every entry matches the manifest's size and sha256, `configHash` matches `project/app.json`, and an entry the manifest does not list is refused. A mismatch is refused outright, never a warning.
5. **What never lands on disk**, each refused by name with the entry's path: a path that is absolute or holds a `..`, `.` or empty segment, a backslash or a NUL; two entries that differ only by letter case; an entry that is not a regular file (symlink, hard link, device, FIFO); a TypeScript file (`.ts`, `.tsx`, `.mts`, `.cts`); an executable (an executable mode bit, or first bytes that are an ELF, Mach-O or PE header or a `#!` line). `public/*.js` is allowed: it is content the app serves to a browser. Every file is written without an executable, setuid or setgid bit, whatever the archive says. An environment file is not a refusal: it is left out and named.
6. **Publisher**: a detached Ed25519 signature over the exact bytes of `manifest.json`, carried as the root entry `manifest.sig` (`{ keyId, algorithm: "ed25519", value }`), checked against the bundle-publisher keys compiled into the binary (a current and a next key). This key set is distinct from the release key `sovrium update` trusts and from `SOVRIUM_BUNDLE_PUBLIC_KEYS`, a Cloud host's variable, which `init` never reads.

   | The archive carries                               | Verdict            | Effect                                                                     |
   | ------------------------------------------------- | ------------------ | -------------------------------------------------------------------------- |
   | `manifest.sig` by an embedded key, valid          | Verified publisher | Imports, and says so                                                       |
   | No `manifest.sig`                                 | Unverified         | Imports with a warning                                                     |
   | `manifest.sig` by a key the binary does not embed | Unverified         | Imports with a warning; the unknown key id is never printed as a publisher |
   | `manifest.sig` by an embedded key, invalid        | Refused            | Nothing is written                                                         |

   **The test seam.** `SOVRIUM_INIT_BUNDLE_PUBLISHER_KEYS` (`<id>:<base64>[,…]`, the keyring format `SOVRIUM_UPDATE_SIGNING_KEYS` uses) REPLACES the embedded keys, so a spec can sign a fixture with a key it just generated. It is honoured only when the bundle was fetched over the network from a loopback host with `SOVRIUM_ALLOW_PRIVATE_OUTBOUND` on, which is the only way such a host is reachable at all. A bundle from any other host, and any `file:` URL or local path, is judged against the embedded keys alone, so the variable can never badge a bundle a person was actually sent. A malformed value refuses the import, naming the variable. Like `SOVRIUM_TEMPLATE_HOST`, it is a testing seam and appears in no published table.

7. **Config**: decoded and validated by the decoder `validate` uses, before a byte is written. A manifest whose `engine.minVersion` is newer than the running engine is refused with "update Sovrium".
8. **Write, atomically**: unpacked into a temporary sibling of `<dir>`, then renamed into place. A refusal leaves no half-written project and no temporary directory behind. A `<dir>` that exists and is not empty is refused, as `init` refuses it.

After an import the project holds `app.yaml` (the decoded config written as YAML, so the comments of the original are not carried), `public/`, `seed/`, the declared assets at their declared paths, and `CLAUDE.md` / `PROMPT.md` at the root when the bundle carries `project/CLAUDE.md` / `project/PROMPT.md`. The provenance sidecar `.sovrium-template.json` records the bundle's IDENTITY, never the link: `name` (the app name), `sha256` (of the archive), `manifestSha256` (of its `manifest.json`), `verdict`, and `host`, the host of the final URL alone, for a fetched bundle. No path and no query is recorded, so a per-recipient token, whether in a query string or in a short link's path (`/k/abc123`), never lands in a file the person may commit.

**`--inspect --json`** runs steps 1 to 7 into a temporary location the engine owns and writes no project. It prints one JSON object: `host`, `name`, `size` (compressed bytes), `sha256`, `verdict`, `containsDemoData` and `file` (the downloaded archive, kept for the confirmation). A refused bundle prints `{ "verdict": "refused", "reason": … }` and exits 1. The desktop shell shows this in its one consent dialog, then imports from `file` with `--expect-sha256` set to the inspected `sha256`, so the bytes approved are the bytes written. It never passes `--with-demo-data`: an app opened from a link starts with no record (`US-DESKTOP-START-PROJECT-005`).

**`--expect-sha256 <hex>`** refuses an archive whose sha256 differs, before anything is written.

**`--with-demo-data`** runs `admin create` and `seed` against the project's data directory (`SOVRIUM_DATA_DIR`), as `sovrium dev` does. The admin is `admin@localhost.sovrium` with a random password, printed once as a JSON line on stdout (`{ "email": …, "password": … }`) and stored nowhere but as a hash in the database. It is refused when the data directory already holds a database, so it can never run twice on one project. A bundle with no `seed/` creates the admin only, and says so. A lost password is recovered with `sovrium admin reset-password` ([admin.md](./admin.md)).

### Example Invocations

```bash
# Scaffold into current directory
$ sovrium init
Wrote app.yaml
Wrote CLAUDE.md
Created Sovrium project in .

# Scaffold into a new directory
$ sovrium init my-project
Wrote my-project/app.yaml
Wrote my-project/CLAUDE.md
Created Sovrium project in my-project

# Use a bundled template
$ sovrium init my-blog --template blog --name "My Blog"

# Refuse to overwrite without --force
$ sovrium init
Error: app.yaml already exists. Pass --force to overwrite.
$ echo $?
1

# Open a starter someone published, with its demo data
$ SOVRIUM_DATA_DIR=~/Sovrium/crm/.sovrium sovrium init --from-bundle https://go.example.com/s/crm-fr ~/Sovrium/crm --with-demo-data
Verified publisher — bundle signed with key sovrium-starters-2026
Created Sovrium project in /Users/me/Sovrium/crm
{"email":"admin@localhost.sovrium","password":"…"}

# Look before importing (the desktop shell's consent dialog)
$ sovrium init --from-bundle https://go.example.com/s/crm-fr --inspect --json
{"host":"go.example.com","name":"crm","size":184233,"sha256":"…","verdict":"verified","containsDemoData":true,"file":"…"}
```

### Acceptance Criteria

The criteria below cover the **invocation contract** for `sovrium init` (positional arg parsing, `--template`/`--name`/`--force` flag dispatch, error messages, exit codes). Behavioral coverage of what gets written to disk (template contents, `CLAUDE.md` body, generated `app.yaml` validity) lives under `US-CLI-INIT-COMMAND` in [init-command.md](../init-command.md) (`CLI-INIT-001..013`).

| Spec ID                      | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                           | Status |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-COMMANDS-INIT-001        | `sovrium init <new-dir>` exits 0 and creates the target directory                                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| CLI-COMMANDS-INIT-002        | `sovrium init` with no positional writes into the current working directory and exits 0                                                                                                                                                                                                                                                                                                                                             | ✅     |
| CLI-COMMANDS-INIT-003        | `sovrium init <dir>` against an existing dir with `app.yaml` exits non-zero with a clear error                                                                                                                                                                                                                                                                                                                                      | ✅     |
| CLI-COMMANDS-INIT-004        | `sovrium init <dir> --force` overwrites an existing `app.yaml` and exits 0                                                                                                                                                                                                                                                                                                                                                          | ✅     |
| CLI-COMMANDS-INIT-005        | `sovrium init <dir> --template <unknown>` exits non-zero when the template name is not bundled                                                                                                                                                                                                                                                                                                                                      | ✅     |
| CLI-COMMANDS-INIT-006        | `sovrium init <dir> --name <appName>` accepts the flag and exits 0                                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| CLI-COMMANDS-INIT-REGRESSION | Full `sovrium init` invocation-contract workflow                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| CLI-COMMANDS-INIT-007        | `init --from-bundle <archive> <dir>` on a local bundle writes `app.yaml` and the files it lists (the bundled config as YAML, each part in the file the layout names), `public/`, `seed/`, the declared assets, `CLAUDE.md` and `PROMPT.md` at the root and a provenance sidecar; the project validates and boots; an unsigned bundle imports with an unverified warning                                                             | ✅     |
| CLI-COMMANDS-INIT-008        | An https source reached through two redirects, ending at a `.tar.gz` path answered as `application/octet-stream`, imports; the sidecar records the bundle identity (app name, archive sha256, verdict) and the host of the final URL, never a path or a query, and no token reaches any project file                                                                                                                                | ✅     |
| CLI-COMMANDS-INIT-009        | A final URL with no extension is recognised as a bundle by its gzip bytes; a `.tar.gz` that does not gunzip is refused; `--from-bundle` on a YAML document points to `--from-url`, and `--from-url` on a `.tar.gz` points to `--from-bundle`                                                                                                                                                                                        | ✅     |
| CLI-COMMANDS-INIT-010        | A bundle signed by an embedded publisher key imports as a verified publisher; a key the binary does not embed, or one only `SOVRIUM_BUNDLE_PUBLIC_KEYS` names, reads as unverified and its key id is never printed                                                                                                                                                                                                                  | ✅     |
| CLI-COMMANDS-INIT-011        | A `manifest.sig` by an embedded key that does not verify is refused, and nothing is written                                                                                                                                                                                                                                                                                                                                         | ✅     |
| CLI-COMMANDS-INIT-012        | An entry whose sha256 or size differs from the manifest, a `configHash` that differs, or an entry the manifest does not list is refused, and nothing is written                                                                                                                                                                                                                                                                     | ✅     |
| CLI-COMMANDS-INIT-013        | A traversing, absolute or backslashed entry path, two entries differing only by case, and a symlink, hard link, FIFO or device entry are each refused by path, and nothing is written inside or outside the target                                                                                                                                                                                                                  | ✅     |
| CLI-COMMANDS-INIT-014        | A TypeScript entry, an entry with an executable mode bit, and an ELF, Mach-O, PE or `#!` entry are each refused by path; `public/*.js` imports, and no imported file keeps an executable, setuid or setgid bit                                                                                                                                                                                                                      | ✅     |
| CLI-COMMANDS-INIT-015        | A source over 25 MiB compressed is refused while streaming, with no `Content-Length` to trust, and a bundle inflating past 100 MiB is refused; nothing is written                                                                                                                                                                                                                                                                   | ✅     |
| CLI-COMMANDS-INIT-016        | A bundle whose config does not validate, or whose `engine.minVersion` is newer than the engine, is refused before any write, and a target directory that is not empty is refused and left untouched                                                                                                                                                                                                                                 | ✅     |
| CLI-COMMANDS-INIT-017        | `--inspect --json` prints the host, name, size, sha256, verdict, `containsDemoData` and the downloaded file, and writes no project; a refused bundle prints a refused verdict and exits 1                                                                                                                                                                                                                                           | ✅     |
| CLI-COMMANDS-INIT-018        | `--expect-sha256` imports the archive whose sha256 it names and refuses any other bytes, writing nothing                                                                                                                                                                                                                                                                                                                            | ✅     |
| CLI-COMMANDS-INIT-019        | `--with-demo-data` creates `admin@localhost.sovrium` with a random password printed once as JSON and loads the seed into the data directory; the booted app signs in with those credentials and serves the seeded rows; the password is in no file                                                                                                                                                                                  | ✅     |
| CLI-COMMANDS-INIT-020        | `--with-demo-data` is refused when the data directory already holds a database, which stays untouched; a bundle with no `seed/` creates the admin only and says so                                                                                                                                                                                                                                                                  | ✅     |
| CLI-COMMANDS-INIT-021        | A bundle whose config declares a `code` step imports, and beside the publisher verdict the output says the project contains code, naming the automation and the step; `--inspect --json` lists each one under `containsCode` (empty for a bundle with none)                                                                                                                                                                         | ✅     |
| CLI-COMMANDS-INIT-022        | A remote template with an `app.ts` at its root is refused with exit 1 unless `--allow-code` is given, saying it contains code, naming `app.ts`, the flag and that nothing was written; a template with no code is created and says nothing about code                                                                                                                                                                               | ✅     |
| CLI-COMMANDS-INIT-023        | A remote template whose config, partials included, declares a `code` step is refused with exit 1 unless `--allow-code` is given, naming the automation and the step; with the flag the project is created and the output still names the step                                                                                                                                                                                       | ✅     |
| CLI-COMMANDS-INIT-024        | `--from-url` of a document declaring a `code` step forks it and says the project contains code, naming the automation and the step; a document with none says nothing about code                                                                                                                                                                                                                                                    | ✅     |
| CLI-COMMANDS-INIT-025        | `--from-url` refuses a redirect hop whose host name resolves to a private address: it exits 1 naming the hop as a private-network address and saying every redirect hop is checked, writes nothing, and the hop receives no request                                                                                                                                                                                                 | ✅     |
| CLI-COMMANDS-INIT-026        | `--from-bundle` refuses a redirect hop whose host name resolves to a private address: it exits 1 naming the hop as a private-network address and saying every redirect hop is checked, writes nothing, and the hop receives no request                                                                                                                                                                                              | ✅     |
| CLI-COMMANDS-INIT-027        | `--from-url --inspect` runs every fork check, writes nothing, and prints the `--from-bundle --inspect` JSON: final host, name, size, sha256, `unverified`, `containsDemoData` false, each code step under `containsCode`, `file` null; a refused document exits 1                                                                                                                                                                   | ✅     |
| CLI-COMMANDS-INIT-029        | A bare `init` and `init --typescript` each write a `PRODUCT.md` opening `# Product` then the business-brief marker (Platform `web`, Users not recorded yet), and neither writes a `DESIGN.md` or anything under `.impeccable/`                                                                                                                                                                                                      | ✅     |
| CLI-COMMANDS-INIT-030        | The records are add-only: `init --force` rewrites the config but leaves a hand-written `PRODUCT.md` and `DESIGN.md` byte for byte and writes nothing under `.impeccable/`; a project holding only its own `PRODUCT.md` gets no `DESIGN.md`                                                                                                                                                                                          | ✅     |
| CLI-COMMANDS-INIT-031        | A remote template whose config is an `app.ts`, created with `--allow-code`, and a `--from-url` fork each get a `PRODUCT.md` and no `DESIGN.md` or `.impeccable/`; the `app.ts` is never run, and the output names no `DESIGN.md` command                                                                                                                                                                                            | ✅     |
| CLI-COMMANDS-INIT-032        | Two entries one name on a disk that folds case and Unicode form (`ſ` and `s`, the Kelvin sign and `k`, a composed and a decomposed accent) are refused by path, and nothing is written                                                                                                                                                                                                                                              | ✅     |
| CLI-COMMANDS-INIT-033        | A bare `init`, `init --typescript` and `init --template hello-world` each write the portable set: an `AGENTS.md` naming the app, `sovrium dev`, `PRODUCT.md`, the `sovrium-app` skill and `sovrium docs`; a `CLAUDE.md` under 200 bytes whose first line is `@AGENTS.md`; the same skills under `.agents/skills/` and `.claude/skills/`, file for file; and a `.mcp.json` whose one server `sovrium` runs `sovrium mcp --project .` | ✅     |
| CLI-COMMANDS-INIT-034        | The brief of a bare `init` and of `init --typescript` is an `AGENTS.md` of at most 2048 bytes that still names `sovrium dev`, `PRODUCT.md`, the `sovrium-app` skill and how config writing is switched on (`MCP_CONFIG_WRITE`)                                                                                                                                                                                                      | ✅     |
| CLI-COMMANDS-INIT-035        | An existing `AGENTS.md`, a `CLAUDE.md` that does not import it and a `.mcp.json` with another server are kept byte for byte under `init --force`; the output says to add `@AGENTS.md` to `CLAUDE.md` and the `sovrium` server to `.mcp.json`                                                                                                                                                                                        | ✅     |
| CLI-COMMANDS-INIT-036        | `init` installs no optional resource: no skill beyond Sovrium's own in either skills folder, `.mcp.json` holds only `sovrium`, and the output and `AGENTS.md` each name `sovrium add --list`                                                                                                                                                                                                                                        | ✅     |
| CLI-COMMANDS-INIT-037        | `init --from-bundle` restores the `AGENTS.md`, `CLAUDE.md`, `PRODUCT.md` and `PROMPT.md` a bundle carries at the project root, byte for byte, in place of the ones `init` would write, and the project validates                                                                                                                                                                                                                    | ✅     |
| CLI-COMMANDS-INIT-038        | A remote template's environment files are left out and named by path, in any folder and letter case, while its `.env.example` and every other file are created; a `.env` already in the folder is kept, `--force` included; a template that holds none says nothing                                                                                                                                                                 | ✅     |
| CLI-COMMANDS-INIT-039        | `init --from-bundle` leaves out and names the environment files a bundle carries, whoever signed it, and writes its `.env.example` and every other file                                                                                                                                                                                                                                                                             | ✅     |
| CLI-COMMANDS-INIT-040        | A data directory (`.sovrium`) in a remote template or a bundle is never written, in any folder and letter case, and is named as left out; `.sovrium-version` and every other file are created, and a data directory already in the folder is kept, `--force` included                                                                                                                                                               | ✅     |
| CLI-COMMANDS-INIT-041        | A remote template's links are left out and named, a link to a folder included, and every regular file is created                                                                                                                                                                                                                                                                                                                    | ✅     |
| CLI-COMMANDS-INIT-042        | When a remote template cannot be written to its end, `init` exits 1 naming the file that stopped it and the folder that now holds a part of it, and never says that nothing changed                                                                                                                                                                                                                                                 | ✅     |
| CLI-COMMANDS-INIT-043        | A project created from a remote template ignores `.sovrium/`, `.env` and `.env.local` in git whatever `.gitignore` the template brings, whose own lines are kept; a `.gitignore` already in the folder is left as it is                                                                                                                                                                                                             | ✅     |
| CLI-COMMANDS-INIT-044        | `init --from-bundle` prints the app name and the paths a bundle carries with their control characters as visible escapes, when it creates the project and when it refuses the bundle                                                                                                                                                                                                                                                | ✅     |
| CLI-COMMANDS-INIT-045        | When `SOVRIUM_DATA_DIR` names a folder of the new project, only the files a server keeps there are left out and named, from a remote template and from a bundle, and every other file of that folder is created                                                                                                                                                                                                                     | ✅     |
| CLI-COMMANDS-INIT-046        | A database at the place `DATABASE_URL` names inside the project is left out and named with the files beside it, whether the command's environment or the `.env` already in the folder sets it                                                                                                                                                                                                                                       | ✅     |
| CLI-COMMANDS-INIT-047        | A version control folder in a remote template or a bundle is never written, under any name and letter case its tool opens it by, and is named as left out with the reason, while every other file is created                                                                                                                                                                                                                        | ✅     |
| CLI-COMMANDS-INIT-048        | A remote template that holds a file and a folder of one name is refused as one that cannot be read, with nothing written and the name printed as text                                                                                                                                                                                                                                                                               | ✅     |
| CLI-COMMANDS-INIT-049        | `init` says to read a project made from a repository or a bundle before starting it, installing its dependencies or opening it in an editor, whoever signed it, and says nothing of it for a blank project                                                                                                                                                                                                                          | ✅     |
| CLI-COMMANDS-INIT-050        | `--from-bundle` refuses, by path, a bundle that carries a file where a file of the configuration is to be written, and nothing is written; the same file under another name imports                                                                                                                                                                                                                                                 | ✅     |

> **`--from-url --expect-sha256`** (`CLI-COMMANDS-INIT-028`) is covered by a sibling story, with what a fork records about its source: [init-from-url-provenance.md](./init-from-url-provenance.md) (`US-CLI-COMMANDS-INIT-FROM-URL-PROVENANCE`).
>
> **Bundle contract** (verbatim template tree copy, including the template's `CLAUDE.md`, with the binary's agent skills written beside it) is covered by a sibling story: [init-template-bundle.md](./init-template-bundle.md) (`US-CLI-COMMANDS-INIT-TEMPLATE-BUNDLE`), spec file `specs/cli/commands/init-template-bundle.spec.ts`.

### Implementation References

- Command handler: `src/cli/commands/init.ts`
- Argument parser: `src/cli/runtime/dispatch.ts` (`parsed.configFile` for positional, `parsed.templateName`, `parsed.appName`, `parsed.forceFlag`)
- Bundled templates: `src/templates/<slug>/`
- Template resolution: `src/cli/commands/init/from-template.ts`
- E2E spec: `specs/cli/commands/init.spec.ts`
- Bundle import: `src/cli/commands/init/from-bundle.ts` (the verb), `init/from-bundle-source.ts` (fetch, cap, recognition), `init/from-bundle-open.ts` (every check), `init/from-bundle-write.ts` (atomic write, provenance); the fetch reuses `fetchFollowingRedirects` (`src/infrastructure/egress/follow-redirects.ts`); inflation `gunzipBounded` (`src/domain/kernel/format/bounded-gunzip.ts`) at `BUNDLE_MAX_STORED_BYTES`; integrity `verifyBundle` (`src/application/use-cases/server/bundle-verification.ts`); signature `verifyDetached` (`src/domain/kernel/identity/ed25519.ts`); config decode `decodeAppConfigObject` as `init --from-url` uses it; tar headers `readTarEntries` (`src/domain/kernel/format/tar-entries.ts`), since `Bun.Archive#files()` drops symlinks; demo data the `prepareData` logic `src/cli/commands/dev.ts` shares
- Pure rules (unit-tested): `src/domain/kernel/identity/bundle-entry-refusal.ts` (which entry never lands on disk), `src/domain/kernel/identity/bundle-publisher.ts` (the publisher verdict), `src/domain/models/process-env/bundle-publisher-keys.ts` (the embedded keys and the loopback-only test override); the sidecar records the final URL's host alone, so no stripping function is needed
