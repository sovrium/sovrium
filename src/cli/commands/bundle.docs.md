# Bundle an App

> Package an app for deployment with `sovrium bundle`: one archive holding the config resolved and validated into JSON, the static files, the seed data and the files its pages read, with every entry checksummed.

Use when the person asks: "package my app to send to the host", "make a starter others can open", "build the deployment archive".

## Operation

`sovrium bundle` resolves your TypeScript and `$ref` files once, on your machine, and writes one checksummed `.tar.gz` a host can verify before trusting it.

```console
$ sovrium bundle app.ts --output dist/crm.tar.gz
Bundle written to dist/crm.tar.gz (6 files, 41 KB).
```

- `Usage: sovrium bundle [config] [options]`; with no config, `app.ts`, `app.yaml`… in the current directory.
- Without `--output`, the archive is `sovrium-bundle-<app>-<YYYYMMDD>-<HHMMSS>.tar.gz` in the current directory, with the app name made URL-safe (`@atelier/crm` becomes `atelier-crm`).
- The config is validated first, as `sovrium validate` does; an invalid one prints the report, exits `1` and writes nothing.
- The manifest and running an unpacked bundle: **Inside a Bundle** ([bundle-contents](/en/docs/bundle-contents)).

## What the archive holds

- `manifest.json`: the format, the engine version, the app's name and slug, the date, and every other entry with its size and sha256.
- `project/app.json`: the config resolved: every `$ref` inlined (one into a folder listed under `sharedFolders` too, and the list dropped, so a host never needs those folders), a TypeScript config evaluated, written as JSON, never as code. It is not filled with defaults; `$env.NAME` references stay references, and `.env` is never included.
- `public/…`: the static files `sovrium start` would serve, when the app has a `public/` directory. `SOVRIUM_PUBLIC_DIR` picks another static directory, and `SOVRIUM_PUBLIC_DIR=none` leaves it out.
- `seed/…`: the `seed/<table>.yaml` files, when the app has a `seed/` directory.
- `project/<path>`: each file the config declares under `assets`, at the path it declares; and each markdown file a page reads (the files a `contentDir` matches, the file a `markdown.file` names, and a page's `source.file` when it is a `.md` file) at its path from the config's directory.
- `project/AGENTS.md` (the brief every AI reads first), `project/CLAUDE.md` (which imports that brief or, in an older project, holds it), `project/PRODUCT.md` (what the app is for) and `project/PROMPT.md` (the first prompt to give that AI), each when it sits beside the config. They make the bundle a starter: `sovrium init --from-bundle` puts them back at the project root.

## Constraints

The bundle stops, names the file, and writes nothing when:

- a `$ref` target is outside the config's directory and every folder listed under `sharedFolders`;
- a declared asset is missing, outside the project, or inside `public/`, or is named `app.json`;
- a markdown path is absolute, leads outside the config's directory, or would overwrite `project/app.json`.

It warns, carries nothing for that page, and still exits `0` when a `contentDir` directory does not exist yet, or a `markdown.file` names a missing file. A page file or content folder below a name starting with a dot, or in the data directory, counts as missing.

- An environment file, a `.sovrium` folder or a version control folder (`.git`, `.hg`) under `public/` or `seed/` is left out and named; `.env.example`, `.env.sample` and `.env.template` travel. One listed under `assets` is refused: remove it from the list. A link that leads to one is refused too.
- The files a server keeps are left out and named wherever `SOVRIUM_DATA_DIR`, `DATABASE_URL` or `STORAGE_LOCAL_DIRECTORY` puts them under `public/` or `seed/`; an asset or a page that names one is refused. Keep the pictures the site shows in another folder of `public/`.
- Refused: `STORAGE_LOCAL_DIRECTORY` is `public/` or `seed/` itself. Set it to a folder of its own, like `./uploads`.
- A file two pages read, or also declared as an asset, is carried once.
- A `source.file` that is not `.md` is neither carried nor checked.
- An engine older than 0.38 refuses a bundle that carries an asset.

## Prove it live

The command prints `Bundle written to <file> (<n> files, <size>).`; `tar -xzf` it and `sovrium validate project/app.json` passes.
