# A Hosted App's Variables

> Set, list and remove the environment variables of an app hosted on a Sovrium Cloud with `sovrium env`: from a file you name, by name only, never printing a value.

Use when the person asks: "put my Brevo key on the hosted app", "which secrets are missing online?", "remove the old Mailchimp key", "change the API key and apply it now".

## Operation

An app's secrets live in the cloud, never in the bundle, and reach the app on its next deployment. `sovrium env` finds the app and signs in as **Deploy to a Sovrium Cloud** does ([deploy](/en/docs/deploy)).

```console
$ sovrium env push ./production.env
app address atelier-crm (from name @atelier/crm)
  skipped    PORT (set by the platform)
  ignored    LEGACY_MAILCHIMP_KEY (not declared in the config)
  to add     BREVO_API_KEY
  to keep    ANALYTICS_SITE_ID (already set; --overwrite replaces it)
Send 2 variables to atelier-crm? [Y/n] y
  added      BREVO_API_KEY
  unchanged  ANALYTICS_SITE_ID (already set; --overwrite replaces it)
They reach the app on its next deployment.
```

- `sovrium env push <file> [config] [--app <slug>] [--overwrite] [--plain <NAME>]… [--redeploy] [--yes]`
- `sovrium env list`: each variable's kind (`secret`, `plain`) and source (`set`, `platform`), then the required variables the app lacks, under `Missing, so the next deployment is refused until they are set:`. No value is printed. `--json` prints the same as JSON.
- `sovrium env unset <NAME>… [config] [--app <slug>] [--yes]`: removes the named variables after asking, and says which were removed and which were not set.

## `sovrium env declared`

```console
$ sovrium env declared --json
[{"name":"BREVO_API_KEY","service":"Sends the invoice reminders"},{"name":"HELLOASSO_CLIENT_ID","service":"Helloasso client id"}]
```

It lists the variables your config declares under `env`, in order, each with the service it serves: the entry's `description`, else its name made readable. It reads the config only, with no sign-in and no network. Names the platform sets are left out, and no value or default is printed. Without `--json`, it prints one line per variable.

## What `push` sends

- Only the file you name is sent: `NAME=value` per line, with `#` comments and blank lines. A `.env` beside the config is read by the server you start there; `push` sends it only when you name it.
- Only what your config declares under `env` is sent. Other names are ignored and listed. Names the platform sets (`PORT`, `BASE_URL`, `AUTH_SECRET`, `NODE_ENV`, every `SOVRIUM_*` and others) are skipped.
- Add only: a variable already set is kept unless you pass `--overwrite`.
- Secret by default, readable by the operator only. `--plain <NAME>` sends that one as a plain value; repeat it for several.
- `--redeploy` redeploys the live bundle at once, so the new values take effect now.
- Each name gets a result: `added`, `unchanged`, `replaced`, or `refused` with its reason.

## Constraints

- A config that does not validate is refused, with its problems listed.
- A value that would reach the app altered is refused: empty, on several lines, holding a backslash, starting with a quote, or starting or ending with a blank. The push names each variable, never its value. Fix the file and push again.
- A terminal asks once before `push` or `unset`; a script must pass `--yes`.
- Removing a variable your config still requires prints a warning: the next deployment is refused until you set it again.

## Prove it live

`sovrium env list` shows the pushed name as `set`, and no longer lists it under `Missing`.
