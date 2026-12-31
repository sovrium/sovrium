# Start & Stop Apps

> Read the state of a supervised Sovrium app, start it, suspend it, restart it or remove it, from an automation on the same machine.

Use when the person asks: "suspend the demo app at night", "restart the CRM app", "is the shop app running?", "delete the old trial app and its files".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: suspend-demo
    trigger: { type: cron, expression: '0 22 * * *', timezone: Europe/Paris }
    actions:
      - { name: demoState, type: instance, operator: status, props: { slug: demo } }
      - { name: suspend, type: instance, operator: stop, props: { slug: demo } }
```

The family is off until the operator sets `SOVRIUM_HOST_ACTIONS=1`: **Instance Actions**.

## Constraints on what each operator runs

Each runs one `systemctl` command on the app's units, and nothing else:

- `status`: `systemctl show --property=ActiveState,SubState,MainPID,NRestarts,MemoryCurrent,Result,ExecMainStatus,InvocationID sovrium-app@<slug>.service`. It reads `active` (`active`, `inactive`, `failed`, `activating`, `deactivating`, `unknown`), `mainPid`, `memoryBytes`, `unitResult`, `execMainStatus` and `invocationId`.
- `start`: `systemctl start sovrium-app@<slug>.socket`: the first request wakes the app.
- `stop`: `systemctl stop sovrium-app@<slug>.socket sovrium-proxy@<slug>.service sovrium-app@<slug>.service`. The socket stops first, so a request cannot wake the app.
- `restart`: as `stop`, then `systemctl start sovrium-app@<slug>.socket sovrium-app@<slug>.service`.
- `remove`: as `stop`, then with `purge: true` deletes the app's folder under `SOVRIUM_INSTANCES_DIR`.
- Logs, backups, seeding and usage: **App Health & Logs**, **Backup, Restore & Seed**.

## Constraints

- A command the host refuses fails the step, naming the unit and the refusal.
- A purge that cannot remove an entry fails and names the entry and its owner's user id. Removing files owned by another account is the host's job: hand the entry back to the agent's user, then run the purge again. Purging an app already removed succeeds.
- A restart waits up to 150 seconds for systemd. If the start fails after the stop, the step says the app was stopped and could not start; its socket still listens, so the next request tries again.

## Prove it live

After the run, `demoState` shows the state before the stop, and a later `status` step shows `active: inactive`; a visit no longer wakes the app until a `start`.
