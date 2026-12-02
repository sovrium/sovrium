# SSH Command Action

> Run a command fixed in the config on one of your own servers, over SSH, with the run's data passed as quoted arguments or as JSON on its input.

`ssh/command` runs a command written in the config on a server you declare, through an `ssh` connection. Run data reaches it only as quoted arguments or JSON on its input.

```yaml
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
          command: /opt/archive/store-invoice.sh --compress
          args: ['--', '{{trigger.data.number}}', '{{trigger.data.customer}}']
          stdin: { total: '{{trigger.data.total}}' }
          okExitCodes: [0, 3]
          timeout: 120000
```

| Operator  | Props                                                                  | Does                                                                                  |
| --------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `command` | `connection`, `command`, `args?`, `stdin?`, `okExitCodes?`, `timeout?` | Runs the command on the host and records its exit code, both outputs and its duration |

<!-- sovrium:options SshCommandActionSchema -->

The connection holds the host, account, credentials and host key fingerprint (see **Connections**). Sovrium never starts a process on its own machine: to run there, declare its SSH server as the host.

## The command is fixed, the data is passed apart

`command` never changes with a run. Each `args` entry is rendered, then quoted as one word, so a `;`, `$( )` or backtick reaches the program as written. `stdin` is one line of JSON, then closed.

Put a literal `--` before arguments from run data, so a value starting with `-` is not read as an option.

:::details When a command or argument is refused

- At validation: a `command` holding `{{ }}`, `$env` or a control character; an argument or input reading `$env`; a connection that is not `ssh`.
- At validation: any template in an automation anyone may start (a public webhook, a form, an auth or comment event, a manual run open to every account, or a call from such an automation). Start it from a schedule, a role-restricted manual run, or a webhook checking a secret.
- Steps reached through an action template or a called automation are checked the same way, as part of the automation the run starts in. An action template offered to AI clients counts as one anyone may start.
- Before connecting: a run-data argument starting with `-` without a `--` before it, or one rendering a NUL. The error names its position, never its value.
- The account must log in with a POSIX shell (`sh`, `bash`, `zsh` …); `fish`, `tcsh` and `csh` read arguments differently.

:::

## The host is identified first

The connection must name the host key fingerprint: `ssh-keyscan -t ed25519 <host> | ssh-keygen -lf -` prints it. A host presenting another key fails the step before any credential is sent.

:::details When the host is refused

- A private, loopback or link-local address is refused unless the operator lists the host in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`.
- A host offering only SHA-1 or CBC algorithms fails as unreachable.

:::

## What the step records

The output is `exitCode`, `stdout`, `stderr`, `stdoutTruncated`, `stderrTruncated` and `durationMs`, read as `{{archive.stdout}}`. An exit code in `okExitCodes` (`[0]` by default) succeeds; any other, or a signal, fails the step.

:::details Limits and switches

- Each output keeps 1 MiB; past it the flag reads `true`.
- `timeout` (60 seconds, 15 minutes at most) covers connecting and running. At the deadline the command gets TERM, and the session closes a second later: write the script to exit on TERM.
- The step is never retried on its own. Add `retry` only for a command safe to run twice.
- `ssh.command` in `SOVRIUM_AUTOMATION_DISABLED_ACTIONS` switches the step off; an app declaring one refuses to start.
- The account on the host is the fence: give it only what the commands need. A confidential run keeps only the exit code and duration.

:::
