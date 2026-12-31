# SSH Command: A Declared Command on a Declared Host

> **Feature Area**: Automations - SSH Action
> **Schema**: `src/domain/models/app/automations/actions/ssh/command.ts` (the `ssh/command` step), `src/domain/models/app/connections/ssh.ts` (the `ssh` connection)
> **E2E Specs**: `specs/automations/actions/ssh.spec.ts`
> **Decision**: DEC-1538 (point 5, Amendments A1, A2 and A3)

## US-AUTOMATIONS-ACTIONS-SSH: Run a Command on One of Our Servers

**As a** developer whose team keeps a few scripts on its own servers (rebuild a report, rotate an export, restart a worker, read a disk's free space),
**I want to** run a command fixed in my config on a host I declare, from an automation, with the run's data passed as arguments or as JSON on its input,
**so that** "when an invoice is approved, run the archiving script on the file server with its number" is configuration, and nobody pastes run data into a shell line.

### Overview

Retool's shell-script resource runs a script on a remote host; n8n's Execute Command runs a shell line on the machine n8n runs on. Sovrium never starts a process on its own machine (DEC-1349), and a shell line assembled from run data is the classic injection. So the step is narrower and safer:

- **An `ssh` connection** names the host, the account and its credentials, and the host key fingerprint, exactly as an `sftp` connection does. The credentials are environment variables; there is no trust-on-first-use.
- **One operator, `ssh/command`**, runs a command whose text is fixed in the config. The text holds no template expression and no `$env` reference; a newline or any other control character is refused.
- **A named command may read variables the configuration writes** (a default, or a word in a step's `$vars`). One filled from the run, from code or from the environment is refused, pointing to `args` (DEC-2114). A `$name` the action does not declare, such as `$HOME`, is the host's and is sent as written.
- **Run data reaches the command two ways only**: `args`, each rendered and then quoted as one word for the POSIX shell, so a space, a quote, a `;`, a `$( )` or a backtick in it reaches the program as written; and `stdin`, a value written as one line of JSON.
- **The output** is the exit code, standard output and standard error (each kept up to 1 MiB, marked when cut) and the duration. An exit code outside `okExitCodes` fails the step and keeps that output on it.
- **To run something on the app's own machine**, the operator declares that machine's SSH server as the host; the command then runs under that account, with the host's own permissions as the fence.

### Configuration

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
    # Only admin and finance may create, update or delete an invoice, so no
    # stranger chooses what reaches the command (DEC-1538 Amendment A3).
    trigger:
      type: record
      events: [update]
      table: invoices
    actions:
      - name: archive
        type: ssh
        operator: command
        props:
          connection: archive-host
          command: /opt/archive/store-invoice.sh --compress
          args: ['{{trigger.data.record.number}}', '{{trigger.data.record.customer}}']
          stdin:
            { total: '{{trigger.data.record.total}}', approvedBy: '{{trigger.data.user.email}}' }
          okExitCodes: [0, 3]
          timeout: 120000
```

### Behaviour

The step resolves the host once, judges the address with the same outbound check every socket dial uses (a private, loopback or link-local address is refused unless the operator lists the host in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`, and a host `SOVRIUM_EGRESS_ALLOW_HOSTS` does not name is refused before it is resolved, DEC-2254), connects to that address, and checks the server's host key against the fingerprint before the account name or any credential is sent. It then opens one session, sends the command line (the fixed text, a space, and each argument quoted as one word), writes `stdin` as one JSON line and closes the input, and waits for the exit. Everything, from resolving the host to the exit, runs under the step's `timeout`; when it is reached the command is sent a TERM signal, the session is closed and the step fails as timed out. The session and the connection are closed when the step ends, whatever its outcome.

The step runs as the automation's run-as identity, with the connection's credential. The engine never retries it on its own: a command may have done its work before a failure, so only a `retry` the author writes re-runs it.

**Refusals.** `sovrium validate` refuses: a command holding a template expression, an `$env` reference or a control character; a step naming a connection that does not exist or is not an `ssh` connection; an argument or an input that reads `$env` (a secret passed on a command line is visible to every process of the host); and any template in an argument or in the input of a step whose automation a stranger may start. **Who may start an automation** is judged on every trigger it has, and a trigger counts as closed only when one of these holds: a schedule (`cron`); the configuration being applied (`config-applied`); a manual run whose `requiredRole` is not the role every new account receives (`auth.defaultRole`, `member` when none is declared), and, when it declares none, whose every page pressing it (a button, a confirm or a data form, at any depth) admits only roles the team grants by hand; a webhook checking a secret the team gave its sender (`bearer`, `apiKey`, `hmac`, `basic`); a `session` webhook whose `requiredRole` is not the role every new account receives; a call from other automations, when at least one calls it and every one of them is closed; a record event on a table no one but roles the team grants by hand may create, update or delete (no grant to everyone, to every signed-in account or to the role every new account receives, no open form adding to it, no open automation writing it, whether by a step or through an agent's record tools, and no agent anyone may ask that holds record tools on it). Every other trigger is open: a public function endpoint, a webhook with no `auth`, a `projectKey` or a `session` webhook any account may call, a sign-up or any other account event, a form, a comment, a signature, an automation's failure, and any kind of trigger added later until it is judged. An automation with one open trigger gives its command steps literal arguments and a literal input only, so nothing reaches the command that the configuration did not write: neither the trigger's data, nor an earlier step's output, nor `this`. These refusals judge every step an automation can run: one reached through an action template, with the template's `$vars` substituted as a run substitutes them, or through a call to another automation, is judged by who may start the automation the run begins in, and a table written through a template counts as written. An argument reading `$env` is refused in every template, whatever reaches it (DEC-1686). Action templates are not MCP tools (DEC-1741), so no template is a root of its own: it is judged by the automation that reaches it. An argument rendered from run data that begins with `-` fails the step before it connects, naming the argument's position and not its value, unless a literal `--` argument comes before it; the program then reads it as data. An argument that renders to a NUL character fails the step before it connects. The operator can switch the step off for the whole instance with `ssh.command` in `SOVRIUM_AUTOMATION_DISABLED_ACTIONS`; an app declaring one then refuses to start, naming the variable, the automation and the step.

**What is recorded and what is not.** The run's step keeps the command text, the exit code, the duration, and standard output and standard error as cut. A confidential automation's step keeps the exit code and the duration only. The server's log never holds an argument, the input, the output, a credential or the host key; it names the connection, the automation and the step.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                                                                                                                                                            | Status |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-SSH-001        | A command step signs in with a key read from the environment, runs the declared command on the host, and records its exit code, standard output, standard error and duration on the run                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-SSH-002        | The host receives the declared command followed by each argument quoted as one word, so an argument holding spaces, quotes, a semicolon, a command substitution and a backtick reaches the program as written                                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-SSH-003        | The command reads the step's input as one line of JSON on its standard input, its template strings rendered from the run                                                                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-SSH-004        | An exit code outside the step's success codes fails the step and keeps the exit code and the output on it, and a listed exit code other than zero succeeds                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-SSH-005        | A host presenting a host key other than the fingerprint fails the step before any sign-in attempt or command reaches it                                                                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-SSH-006        | A command still running at the step's timeout is sent a TERM signal, its session is closed, and the step fails as timed out within the deadline                                                                                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-SSH-007        | Standard output and standard error longer than 1 MiB are each kept up to 1 MiB and marked as cut, and the step still succeeds on its exit code                                                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-SSH-008        | With the host on a private address the operator has not listed, the step fails with the one unreachable message and the host sees no connection, and listing the host lets the same step through                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-SSH-009        | An argument read from a public webhook's data, an argument reading an environment variable, and a step naming a connection that is not an ssh connection are each refused at validate, naming the automation and the step                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-SSH-010        | The server's log holds no argument, input, output or credential of a command, and a confidential automation's step keeps only the exit code and the duration                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-SSH-011        | With ssh.command listed in SOVRIUM_AUTOMATION_DISABLED_ACTIONS, an app declaring a command step refuses to start, naming the variable, the automation and the step                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-SSH-012        | A command step of an automation a stranger may start (a public function endpoint, an open webhook, a sign-up, or a call from such an automation) is refused at validate when its arguments or input hold any template, whether the value comes from the trigger, an earlier step or this, and accepted with arguments the config fixes                               | ✅     |
| APP-AUTOMATION-ACTION-SSH-013        | An argument rendered from run data that begins with '-' fails the step before it connects, naming the argument's position and not its value, and the same value after a literal '--' argument reaches the command                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-SSH-014        | A command step passing run data is refused at validate when a page anyone or any signed-in account may open presses its automation without a declared role, or when an agent a stranger can reach writes the table whose new records start it, and accepted when only the team can take either road                                                                  | ✅     |
| APP-AUTOMATION-ACTION-SSH-015        | A command step reached through an action template, a template inside a template, or a call to an automation only the team may start is judged by who may start the automation the run begins in, so run data from an open trigger is refused at validate whichever way it travels, and a table written through a template counts as written for a record event on it | ✅     |
| APP-AUTOMATION-ACTION-SSH-016        | An argument reading an environment variable is refused at validate when it reaches the command through a template's variables, and when a template nothing runs yet writes it, naming the template and the variable                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-SSH-018        | A named command whose text reads a variable is refused at validate when the variable is filled from the run or the environment, in a step, in a loop or through a second named action, naming the action and the variable, pointing to `args` for a value of the run, and accepted when the configuration writes it                                                  | ✅     |
| APP-AUTOMATION-ACTION-SSH-019        | A value code passes for a variable the command's text reads fails the call before the engine connects, naming the action and the variable and pointing to `args`, and never the value                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-SSH-020        | An argument taken from the run that begins with '-' fails the step before it connects in a loop, in a branch and in a call from code as well, through a named action or to `ssh.command` itself, where every argument counts as taken from the run, and passes after a literal '--'; an option written in the command goes on working                                | ✅     |
| APP-AUTOMATION-ACTION-SSH-021        | A named command keeps the text the configuration gives it, a default, a word a step writes and the host's own `$HOME`, and receives the run's value as one quoted argument, from a step and from code                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-SSH-022        | A command step passing run data is refused at validate when a page anyone may open draws a button on its automation in any place a component keeps other components (a card's footer, an item's media, the cards of a gallery), and accepted there once the automation declares the role it needs                                                                    | ✅     |
| APP-AUTOMATION-ACTION-SSH-023        | In a run started by received mail, a command a script calls runs on no host, called straight, in a loop or by the name of an action, and is refused with `message-derived-destination`, while a command step of the automation runs, and the same script started by a webhook runs all three                                                                         | ✅     |
| APP-AUTOMATION-ACTION-SSH-024        | With `SOVRIUM_EGRESS_ALLOW_HOSTS` set, a command step whose host the list does not name fails with the one unreachable message and the host sees no connection, and listing the host lets the same step through                                                                                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-SSH-REGRESSION | A developer archives an approved invoice with a script on the team's server, passing the invoice's data as arguments and as input, and reads the script's answer in the next step                                                                                                                                                                                    | ✅     |

### Unit contracts (E2E cannot reach them)

- **The quoting helper** (`src/domain/kernel/`, feature-free): one argument in, one word out, `'` around it and every `'` inside written `'\''`. Its test hands a corpus (empty string, spaces, `'`, `"`, `\`, `$(id)`, a backtick, `;`, `|`, `&`, `*`, `~`, a newline, a tab, non-ASCII text) to the real `/bin/sh -c 'printf "%s\n" "$@"' sh <quoted words>` and checks each argument comes back byte for byte, and that a NUL is refused.
- **The socket judge**: the step takes its address from the one outbound check every socket dial uses, never from a second resolution of the name; the census of socket dials counts the SSH command adapter.
- **The output cap** counts bytes, not characters, and cuts on a byte boundary; a cut UTF-8 sequence at the end is dropped rather than replaced.
- **Who may start an automation** (`src/domain/models/app/automations/`, beside the approval lock's trigger rule): one predicate, read by the command step and by the transfer step's paths, decides whether an automation is closed; a trigger is closed only on the list above, every other kind is open, and a chain of calls is closed only when every caller is (a loop of calls is open). A unit corpus holds one config per kind of trigger and per chain.
- **The rendered argument** is checked before the connection: a NUL fails the step, and so does a leading `-` with no literal `--` before it; the error names the argument's position (`argument 2`) and never its value.
- **Output collection** is linear in the bytes received: chunks are kept in a list and joined once, and the 1 MiB cap is counted on the way.
- **The algorithms** are pinned on the client: key exchange, host key, cipher and MAC lists exclude SHA-1 (`ssh-rsa`, `hmac-sha1`, `diffie-hellman-group14-sha1`) and CBC ciphers. A host offering only those fails the step as unreachable, naming the connection.
- **The timeout** sends `TERM`, then closes the channel and the connection after one second whatever the server did with the signal, so the step ends at its deadline even on a server that ignores signal requests.
- **A confidential run's backstop** (`src/infrastructure/database/automation-run-withhold.ts`): the predicate deciding that a step "still holds a value" is total on both dialects, `false` or `true`, never `NULL` (`COALESCE(…, false)` under every `NOT`), with a unit test per dialect over `{}`, a two-key object that is not an outline, `{"exitCode": 0}` and `{"durationMs": 9}`.
- **A run that is not confidential** keeps the rendered arguments and the input on its step, as every step keeps what it sent; only those who may read the automation's runs read them. A secret never reaches them: `$env` is refused in both at validate.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/ssh/command.ts`, `src/domain/models/app/connections/ssh.ts`
- **Adapter**: an SSH command adapter on `ssh2`'s `Client` in `src/infrastructure/connections/`, beside the SFTP adapter, behind one port the handler calls; the address comes from the outbound check's socket judge (ADR-064 D4)
- **Handler**: `src/application/use-cases/automations/action-handlers/` (registered in `registry.ts`)
- **Test double**: an in-spec SSH server on `ssh2`'s `Server`, in `specs/automations/actions/ssh.spec.ts`
- **Dependency**: `ssh2` (already pinned, ADR-061 D3)
- **Decision**: DEC-1538 (point 5, Amendments A1 point 4, A2, A3 and A4), DEC-1686 (steps reached through a template or a called automation)

### What the manual says

- An `ssh` connection must name the server's host key fingerprint, as an `sftp` connection does: `ssh-keyscan -t ed25519 <host> | ssh-keygen -lf -` prints it.
- The command is fixed in the config. Pass run data as `args` or `stdin`; each argument reaches the program as one word whatever it holds, so it is the program that decides what an argument may mean. A program that reads an argument beginning with `-` as an option should be written to stop option parsing (most accept `--` before the data).
- The account the connection signs in with is the fence on the host: give it only what the declared commands need.
- The step's timeout bounds the step, not the program: closing the channel does not stop a program on the host that ignores `TERM`. Write the script to exit on `TERM`.
- The step is not retried on its own. Add a `retry` only for a command that may safely run twice.
- The account the connection signs in with must have a POSIX login shell (`sh`, `bash`, `dash`, `ksh`, `zsh`), the shell the engine quotes arguments for. With `fish`, `tcsh` or `csh` as its login shell an argument is read differently: give the account `/bin/sh`.
- A value that may begin with `-` (a negative number, a name the sender chose) is refused as an argument unless a literal `--` comes before it in `args`. Pass `--` where the program stops reading options there, or pass the value in `stdin`.
- An automation that anyone may start (a public endpoint, a webhook without a secret, a form, a sign-up, a button on a page anyone may open when the run declares no role) passes only literal arguments to a command. To run a command with data a person typed, start it from a manual run restricted to a role, or from a webhook checking a secret you gave its sender.
