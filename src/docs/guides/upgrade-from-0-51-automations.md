# Upgrade from 0.51: automations and scripts

> What Sovrium 0.52.0 does differently when an automation runs with the same config: retries, values passed to code and commands, calls a script makes, browser runs behind a proxy.

Use when the person asks: "I pressed retry and the email went out twice", "my script's call is refused since 0.52", "my ssh step refuses its arguments", "my browser run fails behind our proxy".

## Operation

No operation ships for this yet: edit the step the run history names. A text passed to a named code action goes between quotes:

```yaml
actions:
  - name: greet-client
    variables: { client: '' }
    action:
      type: code
      operator: runTypescript
      props: { code: "return 'Dear ' + '$client'" } # quotes around $client
```

## Upgrading from 0.51: runs you retry

- **Retrying a run that Sovrium stopped on an internal error runs again the step it was in, and those after it.** It used to skip them and end as completed. That step may already have sent or paid something: check before you retry.
- `POST /api/admin/automations/runs/{runId}/retry` answers `202` with the new run's id even when an internal error stops that run, where it answered `500`. Read how it ended in the run itself.
- With `onFailure: rollback`, an undone run gives back the files it replaced. It does not put back a person whose account was erased since: that field is left empty.

## Upgrading from 0.51: values given to code and commands

- A text a run writes outside quotes in a named action's code fails before the code runs: `the named action "greet-client" did not run: its code writes $client outside quotes, where only a number, true or false may go.` Quote it, or pass it through `inputData`.
- A value given to a named action is never read as a template: `{{…}}`, `$env.` or `$name` inside it arrive as those characters.
- An ssh `args` value from run data or from code that starts with `-` is refused before connecting. The error names its position. Put an option in `command`, or a literal `'--'` before the values.
- A script cannot fill a variable of a named ssh command: pass the value in `args` or `stdin`.
- A command your script composes is run as written. Never build it from outside text.

## Upgrading from 0.51: calls a script makes

A call inside a loop, a branch or a named action follows the same rules as a direct one:

- An action listed in `SOVRIUM_AUTOMATION_DISABLED_ACTIONS` is refused: `http.post is turned off on this instance (SOVRIUM_AUTOMATION_DISABLED_ACTIONS).`
- In a run started by received mail, `context.actions.email.send` sends nothing and says so with `message-derived-destination`. Return the result and send it from a step after the script. For several, declare the loop as a step of the automation.
- An `upload` a script passes to `browser.run` attaches only a file the run produced. For another file, write the upload in the configuration.
- When an action fails in a loop or a branch, the script reads its `code`, `status` and `headers` on the error.

## Upgrading from 0.51: browser runs

With a Chrome that Sovrium starts:

- `allowedHosts` applies to every request and connection of `browser/run`, and again after each redirect. List every host the pages need.
- A run goes through `SOVRIUM_EGRESS_PROXY`, else `HTTP_PROXY`, `HTTPS_PROXY` and `ALL_PROXY`, but for `NO_PROXY`, on macOS as on Linux. A login in the proxy's address is sent to it. Check first that this proxy lets through the sites your runs open: **Environment Variables: Browser Limits and Network**.

## Prove it live

Start each automation once by hand: its run history shows every step completed.
