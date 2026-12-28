# Upgrade from 0.51: init and bundle

> What `sovrium init` and `sovrium bundle` leave out, refuse and start in Sovrium 0.52.0, and which programs the command line takes from your machine.

Use when the person asks: "my new project has no .sovrium folder", "the bundle refuses my asset", "sovrium says git or psql is not found", "init made no commit".

## Operation

No operation ships for this yet: keep example data in `seed/`, uploads outside `public/`, then make the bundle again and read what it names.

```bash
sovrium bundle app.yaml
```

## Upgrading from 0.51: a new project

- `sovrium init` from a GitHub repository or a bundle writes no `.sovrium` folder and no environment file, and from a repository no link. Each is named in the output. Move example data to `seed/`, and write your own `.env`.
- It leaves out the files a server keeps where `SOVRIUM_DATA_DIR` or `DATABASE_URL` points inside the project, and writes everything else there.
- `.git` and `.hg` folders are left out and named, by `bundle` too. Start your own history in the project.
- `sovrium init --git` makes no commit in a folder that already is a git repository. Commit the new files yourself.

## Upgrading from 0.51: a bundle

- Environment files under `public/` and `seed/` are left out.
- So are the files a server keeps there, the uploads folder included. Keep the pictures the site shows in another folder.
- An asset that is a link to an environment file, a data directory or a version control folder is refused. Remove it from `assets`.

## Upgrading from 0.51: the programs it starts

- `init`, `backup`, `restore` and `bundle` start no `git`, `psql` or `pg_dump` kept in the project folder, in a `node_modules` of a folder above it, or found by a relative entry of `PATH`. The folder the command runs in counts when it holds the project, except your home folder. Install these programs outside it, or run the command from another folder.

## Prove it live

`sovrium bundle app.yaml` ends without a refusal, and a project made from the archive starts with `sovrium start`.
