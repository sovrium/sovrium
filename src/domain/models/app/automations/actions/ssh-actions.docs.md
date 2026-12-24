# SSH Command Action

> Run a command fixed in the config on one of your own servers, over SSH, with the run's data passed as quoted arguments or as JSON on its input.

Use when the person asks: "archive the invoice on our server once it is approved", "run the backup script from the app", "run our script on the server".

## Operation

No operation ships for this yet: edit the config below.

## Config

The `ssh` connection (see **Connections**) holds the host, account, credentials and host key. To run on Sovrium's own machine, declare its SSH server as the host.

```yaml
env: [{ key: ARCHIVE_HOST }, { key: ARCHIVE_HOST_KEY }]
connections:
  - name: archive-host
    type: ssh
    props:
      host: $env.ARCHIVE_HOST
      username: archiver
      privateKey: $env.ARCHIVE_HOST_KEY
      hostKeyFingerprint: SHA256:9w3y4vQ0e0Q6p2dX9zT1JH3m3ZQm1pHq8lV1m7cWZnk
automations:
  - name: archive-approved-invoice
    trigger: { type: manual, requiredRole: admin }
    actions:
      - name: archive
        type: ssh
        operator: command
        props:
          connection: archive-host
          command: /opt/archive/store-invoice.sh --compress # fixed, never templated
          args: ['--', '{{trigger.data.number}}', '{{trigger.data.customer}}']
          stdin: { total: '{{trigger.data.total}}' }
          okExitCodes: [0, 3]
          timeout: 120000
```

<!-- sovrium:options SshCommandActionSchema -->

## Constraints on the command

- `command` never changes with a run. Each `args` entry is rendered, then quoted as one word, so a `;`, `$( )` or backtick reaches the program as written. `stdin` is one line of JSON, then closed.
- Put a literal `--` before arguments from run data, so a value starting with `-` is not read as an option.
- Refused at validation: a `command` holding `{{ }}`, `$env` or a control character; an argument or input reading `$env`; a connection that is not `ssh`.
- Refused at validation: any template in an automation anyone may start (a public webhook, a form, an auth or comment event, a manual run open to every account, or a call from such an automation). Start it from a schedule, a role-restricted manual run, or a webhook checking a secret.
- Steps reached through an action template or a called automation are checked the same way, as part of the automation the run starts in. An action template offered to AI clients counts as one anyone may start.
- Refused before connecting: a run-data argument starting with `-` without a `--` before it, or one rendering a NUL. The error names its position, never its value.
- The account must log in with a POSIX shell (`sh`, `bash`, `zsh` …); `fish`, `tcsh` and `csh` parse arguments otherwise.

## Constraints on the host

- The connection must name the host key fingerprint: `ssh-keyscan -t ed25519 <host> | ssh-keygen -lf -` prints it. A host presenting another key fails the step before any credential is sent.
- A private, loopback or link-local address is refused unless the operator lists the host in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`.
- A host offering only SHA-1 or CBC algorithms fails as unreachable.

## Constraints on the result

- The output is `exitCode`, `stdout`, `stderr`, `stdoutTruncated`, `stderrTruncated` and `durationMs`, read as `{{archive.stdout}}`. Each output keeps 1 MiB; past it the flag reads `true`.
- An exit code in `okExitCodes` (`[0]` by default) succeeds; any other, or a signal, fails the step.
- `timeout` (60 seconds, 15 minutes at most) covers connecting and running. At the deadline the command gets TERM, and the session closes a second later: make the script exit on TERM.
- The step is never retried on its own. Add `retry` only for a command safe to run twice.
- `ssh.command` in `SOVRIUM_AUTOMATION_DISABLED_ACTIONS` switches the step off; an app declaring one refuses to start.
- A confidential run keeps only the exit code and duration. The host account is the fence: give it only what the commands need.

## Prove it live

Run it by hand as an admin: the run history shows the `archive` step with `exitCode: 0` and the script's `stdout`.
