# App Health & Logs

> Probe whether a supervised Sovrium app answers, and read the newest lines of its journals, from an automation on the same machine.

Use when the person asks: "check that the CRM app answers", "show me the last errors of the shop app", "why did the seed fail on the demo app?".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: watch-crm
    trigger: { type: cron, expression: '*/5 * * * *' }
    actions:
      - { name: probe, type: instance, operator: health, props: { slug: crm } } # ok: true or false
      - name: lastErrors
        type: instance
        operator: logs
        props: { slug: crm, unit: seed, lines: 200, since: '2026-11-27T08:00:00' }
```

The family is off until the operator sets `SOVRIUM_HOST_ACTIONS=1`: **Instance Actions**.

## Constraints on health

- `health` asks `GET /api/health` on the app's loopback port, retrying until it answers or `SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS` (10 seconds) runs out.
- An app that does not answer is a successful step with `ok: false`, carrying the `journal` of its current run.
- A probe never wakes a suspended app: it reads `ok: false`.
- `SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS` takes 100 to 60000 milliseconds. A value outside that range refuses the boot, naming the variable.
- Reading a probe's journal from the release time needs systemd 255 or later. At most 16 KiB of lines are kept.

## Constraints on logs

- `logs` runs `journalctl -u sovrium-<unit>@<slug>.service --no-pager -n <lines>`, plus `--since=` when given.
- `unit` is `app` (default), `seed`, `backup`, `restore` or `proxy`, reading `sovrium-app@<slug>.service`, `sovrium-seed@…`, `sovrium-backup@…`, `sovrium-restore@…` or `sovrium-proxy@…`. Written as is; a template is refused.
- `lines` defaults to 100, at most 1,000.
- `logs` reads the newest lines, not one run: pass `since` to leave an earlier run out. `since` is a date (`2026-10-08`) or a date and time (`2026-10-08T09:30:00`) in the host time zone; refused: an offset or `Z`.
- `journal` and `lines` are shown only to admins. Copied by a later step into a message, they read `***` for anyone else.

## Prove it live

Run history of `watch-crm` shows `probe` with `ok: true`; stop the app and run it again: `ok: false`, with its `journal`. `lastErrors` lists at most 200 lines.
