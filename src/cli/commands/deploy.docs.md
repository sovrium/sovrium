# Deploy to a Sovrium Cloud

> Ship an app from your machine with `sovrium deploy`: the CLI finds or creates the app it deploys to, checks the variables it needs, bundles and uploads it, and ends only once the app answers at its address. Then, if you ask, it fills it with your seed data.

Use when the person asks: "put my app online", "publish the changes", "deploy to the staging app", "create my app on Sovrium Cloud".

## Operation

```console
$ sovrium deploy
app address atelier-crm (from name @atelier/crm)
Create atelier-crm.cloud.sovrium.com? [Y/n] y
Bundled @atelier/crm (6 files, 41 KB).
Uploaded to https://cloud.sovrium.com.
Deployment 42: queued
Deployment 42: validating
Deployment 42: applying
Deployment 42: waking up
Live at https://atelier-crm.cloud.sovrium.com.
```

- `Usage: sovrium deploy [config] [--app <slug>] [options]`; with no config, `app.ts`, `app.yaml`… in the current directory.
- `--yes` (in a script: create the app if it does not exist), `--app atelier-crm-staging`, `--no-wait`, `--env ./production.env` (set the app's variables from that file first), `--seed` (then fill the empty tables from `seed/`).
- The cloud is the one you signed in to with `sovrium login` (**Sign In to a Sovrium Cloud**), or `--host`. In CI, set `SOVRIUM_API_KEY` and `SOVRIUM_HOST` (`https://cloud.sovrium.com` when unset); the key is never sent to another cloud. `--ci` prints JSON lines: **Deploy from CI** ([deploy-ci](/en/docs/deploy-ci)).
- Upload, states and failures: **Following a Deployment** ([deploy-progress](/en/docs/deploy-progress)).

## Which app it deploys to

1. `--app <slug>`, which also rewrites the project's link.
2. The project's link, `.sovrium/cloud.json`, written at the first accepted deployment. A link for another cloud is ignored.
3. The config `name`, lowercased, scope `@` dropped, other runs of characters as `-`: `@atelier/crm` deploys to `atelier-crm`.

- One of your apps: it deploys to it. On the first deploy of a project with no link, a terminal asks `Deploy to your existing app atelier-crm (…)? [Y/n]`; a script goes on and prints which app it uses.
- Free: a terminal asks `Create atelier-crm.cloud.sovrium.com? [Y/n]`; a script is refused unless `--yes` is given. The app is created on your account, then deployed to.
- The bundle lists the names of the variables your config requires, never values. Set them with `--env <file>`, which works as `sovrium env push <file> --yes`, or on the app's environment page.

## Constraints

Each refusal comes before anything is uploaded.

- Sovrium Cloud (`https://cloud.sovrium.com`) is a waiting list: without an account there, host the app yourself (**Installation**).
- Another account's address: choose another with `--app`. An address the cloud does not take: refused with the cloud's reason.
- An address that is not 3 to 28 lowercase letters, digits and `-`, starting and ending with a letter or digit, or a reserved one (`www`, `api`, `admin`, `cloud`, `app`, `apps`, `status`, `docs`, `mail`). It is never shortened: name the app with `--app`.
- An app not on your account: `No app <slug> on your account at <cloud>.`, with how to create it. A cloud without the address lookup needs `--app`.
- No sign-in for that cloud: run `sovrium login` first.
- Missing required variables, each named, or a cloud running the same check, whose message is printed as written.
- An invalid config prints the `validate` report. An archive larger than the cloud accepts prints the cloud's limit.
- `--only` is refused: a deploy always sends the whole config.

## Seeding a hosted app

`--seed` and `sovrium seed --app <slug>`: **Seeding a Hosted App** ([deploy-seed](/en/docs/deploy-seed)).

## Prove it live

The last line reads `Live at <address>.`, and that address serves the app.
