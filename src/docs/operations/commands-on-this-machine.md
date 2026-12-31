# Commands on This Machine

> Run a command of your own on the computer Sovrium runs on, through an SSH server on that same machine, for what Computer Actions do not offer.

Use when the person asks: "run my backup script from the app", "start a program on my Mac every night", "run a command on this computer when an order is approved".

Look at **Computer Actions** first (`automation-actions/automation-computer-actions`). They show a notification, keep the computer awake, list, read, write, move and copy files in folders the person granted, import and export them with a bucket, and open a page or a document. The **Folder Trigger** starts a run when a file arrives, and **Agent Computer Tools** let an unattended agent work in a granted folder. None of them runs a free command, controls the screen, keyboard or mouse, takes a screenshot, reads the clipboard or starts a local MCP server. For a command, this page is the way, and it needs an operator.

## Operation

No operation ships for this, and an operation never sets an environment variable: the operator prepares the machine, then the config below adds the step.

## Set up the machine

On macOS, turn on Remote Login (System Settings, General, Sharing) for one account only. Then:

```bash
ssh-keygen -t ed25519 -N '' -C sovrium-local -f ~/.ssh/sovrium_local
echo "restrict,from=\"127.0.0.1,::1\" $(cat ~/.ssh/sovrium_local.pub)" >> ~/.ssh/authorized_keys
ssh-keyscan -t ed25519 localhost | ssh-keygen -lf -   # the fingerprint to pin
export SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS=localhost:22   # port 22 only
export LOCAL_SSH_KEY="$(cat ~/.ssh/sovrium_local)"
sovrium start
```

## Config

```yaml
env:
  - { key: LOCAL_SSH_KEY, description: Private key that signs in to this machine }
connections:
  - name: this-mac
    type: ssh
    props:
      host: localhost # spelled as in SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS
      username: studio
      privateKey: $env.LOCAL_SSH_KEY
      hostKeyFingerprint: SHA256:9w3y4vQ0e0Q6p2dX9zT1JH3m3ZQm1pHq8lV1m7cWZnk
automations:
  - name: nightly-archive
    trigger: { type: cron, expression: '0 2 * * *' } # only the schedule starts it
    actions:
      - name: archive
        type: ssh
        operator: command
        props:
          { connection: this-mac, command: /Users/studio/bin/archive.sh, args: ['--', 'invoices'] }
```

## Constraints

- Write `localhost:22`, never a bare `localhost`. A bare `localhost` lets every guarded outbound step, `http/*` included, reach every service on this machine, on every port.
- List the host as the connection spells it: `127.0.0.1:22` for `host: 127.0.0.1`.
- Never `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` for this: it lifts the private-address rule for every host.
- The command runs with every right of the account that signs in. Give that account only what the command needs.
- Remote Login also answers other machines on the network. Allow only that account; the key works from this machine only.
- Refused at validation: run data in `args` or `stdin` of an automation anyone may start (a public webhook, a form, a manual run open to every account). Start it from a schedule, a role-restricted manual run, or a webhook checking a secret.
- Do not set this up on a server shared with other people or other apps: every automation of the app, and whoever changes its config, could run commands there as that account.
- Do not give the step to an automation anyone may start, even with literal arguments: each start runs the command.

## Prove it live

`ssh -i ~/.ssh/sovrium_local studio@localhost /Users/studio/bin/archive.sh -- invoices` runs the script from a terminal. Then `sovrium automations test nightly-archive --input run.json` (`run.json`: `{"trigger":{}}`) shows the step `completed`, its `exitCode` 0.

## Related use cases

- **SSH Command Action**: the step's props, its output and its limits.
- **Outbound Requests**: the private-address rule and its allow list.
