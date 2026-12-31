# Computer Actions

> Act on the computer Sovrium runs on: show a notification, keep it awake, or read its power and network state.

Use when the person asks: "tell me on my computer when an invoice is paid", "don't let my computer sleep during the night import", "don't run the export on battery".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: night-import
    trigger: { type: manual, requiredRole: admin } # only the team starts it
    actions:
      - { name: stayAwake, type: computer, operator: keepAwake } # no props
      - { name: machine, type: computer, operator: status } # no props
      - name: tellOwner
        type: computer
        operator: notify # output { shown: true }
        props: { title: 'Import done', body: 'Clients are up to date.' }
```

<!-- sovrium:options ComputerActionSchema -->

## Constraints

- On in the desktop app; off on a server until the operator sets `SOVRIUM_COMPUTER_ACCESS=on`. No config key turns it on, and a config using it starts everywhere. The switch stays in Sovrium's settings, under Your computer.
- `notify` tells whoever sits at this computer, now; nothing is kept. To tell named people on any device, kept until read, use `notification/create`. It works only in the desktop app; on a server it fails `computer_unsupported`.
- `notify`, `keepAwake` and `status` are macOS only for now: elsewhere they fail `computer_unsupported`, naming the system.
- Refused at validation: a `notify` with no `title`, or a title written over 100 characters. A rendered title over 100 or body over 500 is cut with `…`; an empty title shows the automation's name. `title` and `body` may read run data.
- `status` takes no props (any is refused at validation) and answers `{ power: { source, batteryPercent }, network: { online } }`, source `mains`, `battery` or `unknown`; a later step reads `{{steps.<name>.power.source}}`. A figure the system does not report is `unknown` or `null`; a desktop with no battery answers `mains` and `null`.
- `keepAwake` takes no prop and holds until the run ends; a `delay` over a minute or an approval releases it, resuming takes it again. `SOVRIUM_COMPUTER_KEEP_AWAKE_MAX_MS` caps the time held in total (4 hours); at the cap the run carries on.
- `computer`, `computer.notify` or `computer.files` (every file operator) in `SOVRIUM_AUTOMATION_DISABLED_ACTIONS` refuses to start an app holding such a step.

## Constraints on failure codes

A message starts with its code and never shows where a folder is on the machine.

- `computer_unavailable`: access off, or no answer from the desktop app. Turn it on under Your computer (on a server, the operator's variable), or reopen the app.
- `computer_unsupported`: no desktop app for `notify`, `open` or `clipboard`, no adapter for this system, no default printer, or macOS could not ask for notification permission. Run the app in the desktop app on a Mac.
- `computer_permission_denied`: notifications off, or a folder refused. System Settings: Notifications, or Privacy & Security.
- `computer_rate_limited`: 10 notifications in a minute. Notify less often.
- `folder_not_bound`, `folder_unavailable`, `path_refused`, `file_not_found`, `file_exists`, `file_too_large`, `file_type_refused`: a folder or a file; see **Computer Files**.
- `text_too_large`: a text over its limit. Shorten it.

## Prove it live

Run it from the console in the desktop app on a Mac: the notification appears, and the `machine` step shows `power.source` and `network.online`.
