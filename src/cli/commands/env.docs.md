# A Hosted App's Variables

> Set, list and remove the environment variables of an app hosted on a Sovrium Cloud with `sovrium env`: from a file you name, by name only, never printing a value.

An app's secrets live in the cloud, never in the bundle, and reach the app on its next deployment. `sovrium env` finds the app and signs in as [`sovrium deploy`](/en/docs/deploy) does.

## `sovrium env push`

```text
Usage: sovrium env push <file> [config] [--app <slug>] [--overwrite] [--plain <NAME>]… [--redeploy] [--yes]
```

```console
$ sovrium env push ./production.env
app address atelier-crm (from name @atelier/crm)
  skipped    PORT (set by the platform)
  ignored    LEGACY_MAILCHIMP_KEY (not declared in the config)
  to add     BREVO_API_KEY
  to add     HELLOASSO_CLIENT_ID
  to keep    ANALYTICS_SITE_ID (already set; --overwrite replaces it)
Send 3 variables to atelier-crm? [Y/n] y
  added      BREVO_API_KEY
  added      HELLOASSO_CLIENT_ID
  unchanged  ANALYTICS_SITE_ID (already set; --overwrite replaces it)
They reach the app on its next deployment.
```

- **Only the file you name** is read: `NAME=value` per line, with `#` comments and blank lines. No command reads a `.env` on its own.
- **Only what your config declares** under `env` is sent. Other names are ignored and listed. Names the platform sets (`PORT`, `BASE_URL`, `AUTH_SECRET`, `NODE_ENV`, every `SOVRIUM_*` and others) are skipped.
- **Add only.** A variable already set is kept unless you pass `--overwrite`.
- **Secret by default**, readable by the operator only. `--plain <NAME>` sends that one as a plain value; repeat it for several.
- **`--redeploy`** redeploys the live bundle at once, so the new values take effect now.

Each name gets a result: `added`, `unchanged`, `replaced`, or `refused` with its reason.

:::details When `push` stops before sending

- **A config that does not validate** is refused with its problems listed.
- **A value that would reach the app altered**: empty, on several lines, holding a backslash, starting with a quote, or starting or ending with a blank. The push names each variable, never its value. Fix the file and push again.
- **A script without `--yes`.** A terminal asks once; a script must pass `--yes`.

:::

## `sovrium env list`

```console
$ sovrium env list
Variables of atelier-crm on https://cloud.sovrium.com:
  BREVO_API_KEY         secret  set
  ANALYTICS_SITE_ID     plain   set
  BASE_URL                      platform
Missing, so the next deployment is refused until they are set:
  HELLOASSO_CLIENT_ID   missing
```

It lists each variable's kind and source, then the required variables the app lacks. No value is printed. `--json` prints the same as JSON.

## `sovrium env unset`

```text
Usage: sovrium env unset <NAME>… [config] [--app <slug>] [--yes]
```

It removes the named variables after asking, and says which were removed and which were not set. A script needs `--yes`. Removing a variable your config still requires prints a warning: the next deployment is refused until you set it again.
