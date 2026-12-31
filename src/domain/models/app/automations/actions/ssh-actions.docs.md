# SSH Command Action

> Run a command fixed in the config on one of your own servers, over SSH, with the run's data as quoted arguments or JSON on its input.

Use when the person asks: "archive the invoice on our server once it is approved", "run our script on the server".

## Operation

No operation ships for this yet: edit the config below.

## Config

The `ssh` connection (see **Connections**) holds the host, account, credentials and host key. For Sovrium's own machine, declare its SSH server.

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
          command: /opt/archive/store-invoice.sh --compress
          args: ['--', '{{trigger.data.number}}', '{{trigger.data.customer}}']
          stdin: { total: '{{trigger.data.total}}' }
```

<!-- sovrium:options SshCommandActionSchema -->

## Constraints on the command

- In a step or a named action, `command` never changes with a run. A named one may read a variable the config writes (a default, a word in `$vars`); `$HOME` and other undeclared names go as written.
- A command your code writes is run as written. Never build it from outside text: pass that in `args`, after a literal `--`, or in `stdin`. A value code passes for a named command's variable is refused before connecting.
- Each `args` entry is rendered, then quoted as one word, so a `;` arrives as written. `stdin` is one line of JSON, then closed.
- Refused at validation: a `command` holding `{{ }}`, `$env` or a control character, or a `$ref` that fills one of its variables so; an argument or input reading `$env`; a connection that is not `ssh`.
- Refused at validation: any template in an automation anyone may start (a public webhook, a form, an auth or comment event, a manual run open to every account, a button anywhere on a page anyone may open, or a call from one). Start it from a schedule, a role-restricted manual run, or a webhook checking a secret.
- What code passes in `args` is refused neither at validation nor in the run: it is quoted.
- Put a literal `--` before arguments from run data: without it, a value starting with `-` is refused before connecting, in a loop, a branch or a call from code too. A NUL always is. The error names the position, never the value.
- A step reached through an action template or a called automation is judged by the automation the run starts in.
- The account's login shell must be POSIX (`bash`, `zsh`), not `fish` or `csh`.

## Constraints on the host

- `ssh-keyscan -t ed25519 <host> | ssh-keygen -lf -` prints the host key fingerprint the connection must name. Another key fails before any credential is sent.
- A private, loopback or link-local address is refused unless `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lists the host. When `SOVRIUM_EGRESS_ALLOW_HOSTS` is set, it must name the host too, or the step fails as unreachable.
- A host with only SHA-1 or CBC algorithms fails as unreachable.

## Constraints on the result

- The output is `exitCode`, `stdout`, `stderr`, `stdoutTruncated`, `stderrTruncated` and `durationMs`, read as `{{archive.stdout}}`. Each keeps 1 MiB; past it its flag is `true`.
- An exit code in `okExitCodes` (default `[0]`) succeeds; any other, or a signal, fails.
- `timeout` (60 seconds, 15 minutes at most) covers connecting and running. Then the command gets TERM, on which the script must exit; the session closes a second later.
- Never retried on its own: add `retry` only if safe to run twice.
- `ssh.command` in `SOVRIUM_AUTOMATION_DISABLED_ACTIONS` switches the step off; an app declaring one refuses to start.
- A confidential run keeps only the exit code and duration. Give the host account only what commands need.

## Prove it live

Run it as an admin: the run history shows `archive` with `exitCode: 0` and the script's `stdout`.
