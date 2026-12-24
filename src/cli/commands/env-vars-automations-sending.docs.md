# Environment Variables: Automation Sending Limits

> How many approval emails and text messages one automation sends in an hour, how big a file a transfer moves, and how big a received email may be.

Use when the person asks: "this instance must send no text messages", "the approvers stopped getting emails", "move a 200 MB file to the drive", "accept bigger attachments on the email trigger".

## Operation

No operation ships for this yet: edit the config below. The config is the environment: `.env` beside the app or the host's environment, read at boot.

## Config

```bash
SOVRIUM_AUTOMATION_SMS_PER_HOUR=0                  # this instance sends no text messages
SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES=268435456    # 256 MiB, the most allowed
```

## Variables

- `SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR` (`200`): most approval emails one automation sends in any 60 minutes, 0 to 1000000; 0 sends none.
- `SOVRIUM_AUTOMATION_SMS_PER_HOUR` (`50`): most text messages one automation sends in any 60 minutes, 0 to 100000; 0 sends none.
- `SOVRIUM_AUTOMATION_MAX_TRANSFER_BYTES` (`104857600`, 100 MiB): largest file one `transfer` step moves, 1024 to 268435456 (256 MiB).
- `SOVRIUM_EMAIL_INBOUND_MAX_BYTES` (`10485760`, 10 MiB): largest message an email trigger's relay accepts, 1024 to 26214400 (25 MiB).
- `SOVRIUM_EMAIL_INBOUND_ATTACHMENT_MAX_BYTES` (`5242880`, 5 MiB): largest attachment of a received message that is stored, 1024 to 26214400 (25 MiB).

## Constraints

- A value outside its range refuses to start the server, naming the variable and the value.
- Approval emails count one per recipient. Requests beyond the bound are created and answered in the app, without email, and the server logs a warning naming the automation and the variable.
- A step whose text-message recipients would pass the bound sends none and fails, naming the variable.
- A transfer download fails as its bytes pass the bound and nothing of it is kept. It is held in memory while it is stored, about twice its size at its peak. A larger upload is refused before connecting.
- A received message over its bound is answered `413`, read no further than the bound.
- A larger attachment is listed `too-large` and not stored; the message still starts its run.
- Run length, steps and retention: **Env Vars: Automation Limits**.

## Prove it live

With `SOVRIUM_AUTOMATION_SMS_PER_HOUR=0`, run an automation with a text-message step: the step fails, naming `SOVRIUM_AUTOMATION_SMS_PER_HOUR`.
