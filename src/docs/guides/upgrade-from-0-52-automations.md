# Upgrade from 0.52: automations and buttons

> Whose press of a button starts an automation in Sovrium 0.53, who may start a run over, which conditions read differently, and the pictures of a PDF step.

Use when the person asks: "the button does nothing for my team since the update", "my colleague can no longer replay a run", "an automation started, or did not, after the update", "my PDF step says the picture is above the limit".

## Operation

No operation ships for this yet: for each button that starts an automation, compare who sees it with who the automation lets start it.

```yaml
automations:
  - name: send-quote
    permissions: { trigger: [admin, sales] } # everyone who presses the button
    trigger: { type: manual, requiredRole: sales }
    actions:
      - {
          name: mail,
          type: email,
          operator: send,
          props: { to: owner@riverside.example, subject: Quote, body: Ready },
        }
```

## Upgrading from 0.52: who starts an automation

- **An automation's `permissions.trigger` holds on every road**: a page button, a data form and a table's button field ask it, as the API, MCP and the chat do. Add each role that presses the button; `all` admits visitors who are not signed in. With neither `permissions.trigger` nor `requiredRole`, the page's `access` alone decides.
- **A button runs its automation only where the page draws it for that reader.** Hidden from her by `visibility`, on it or on what holds it, in a column she may not see, or in a dialog nothing on her page opens, it runs nothing. Place the button where she sees it. A program starts the automation with `POST /api/automations/{name}/trigger`, on an account the automation lets start it.
- **A run is replayed or cancelled by an admin, or by the person who started it by hand while the automation still lets her start it.** Anyone else gets `404`, though she may still read the run. Give her role back in `permissions.trigger`, or ask an admin.
- **A button placed in a template's named slot now starts its automation.** In 0.52 it did nothing: check what it runs before the update.

## Upgrading from 0.52: conditions read differently

- **A record trigger's condition that names a number field by its column compares numbers.** `{ field: weight, operator: greaterThan, value: 1000 }` started for 900; it no longer does, and `12.50` equals `12.5`. A condition written `{{trigger.data.record.weight}}` still compares text.
- **A relative date is read as a date** in that condition and in the `filter` of a record step: `$today`, `$today+2d`, `$startOfMonth`, `$now-1h`, in `SOVRIUM_TIMEZONE`. 0.52 compared it as text. A value that only looks like one, such as `$today+1m`, stays text, and `sovrium validate` warns, naming it.
- **`exemptRoles` of a table rule applies to an automation.** A record step is judged with the role of the account `runAs` names, or of the person who started the run by hand: a write a rule refused may now pass. A run that acts for nobody is still held by every rule.

## Upgrading from 0.52: the pictures of a PDF step

- **A PNG or a WebP above 50 million pixels is refused** by `pdf/fromImages`, `pdf/watermark`, `pdf/stamp` and `document/convert`: the step fails, and its error names the picture's size. Resize the picture first, or send a JPEG, which has no such limit. A watermark or a stamp takes a PNG or a JPEG.

## Prove it live

Signed in with each role that uses the button, press it: the run history shows one run per press, under that person's name.
