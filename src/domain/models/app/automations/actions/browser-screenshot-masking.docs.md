# Browser Screenshot Masking

> What a browser run's screenshots, and the page a model reads, cover once a secret is typed, and the pages where the cover cannot be drawn.

Use when the person asks: "will the screenshot show my card number", "the screenshot step failed on the payment page", "hide the password in the pictures".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: CARD_NUMBER }]
automations:
  - name: pay-supplier
    trigger: { type: manual }
    actions:
      - name: pay
        type: browser
        operator: run
        props:
          allowedHosts: [pay.example.com]
          artifacts: { screenshots: steps } # set off on a page where covers fail
          steps:
            - { do: goto, url: https://pay.example.com/checkout }
            - { do: screenshot, optional: true } # before the secret is typed
            - { do: fill, target: { label: Card number }, value: $env.CARD_NUMBER }
            - { do: screenshot, optional: true } # skipped, not failed, when covers cannot be drawn
```

## Constraints on what is covered

- Every field and text of the page that holds a value typed from `$env` or marked `sensitive: true`, alone or inside a longer value, is painted over, even after the page redraws the field.
- A value spread over several fields of one form (or of the page outside any form), such as a card number in four boxes, is painted over in those fields only, however each box is wrapped. The next field stays visible.
- A field still holding exactly the plain text a `fill` step or the agent typed into it is never searched and joins no such run: it shows as typed. Once the page changes that text, it is searched again.
- The page a model reads (the browser agent, self-healing) shows `***` wherever a screenshot would cover a secret. Where the secret cannot be told apart from the rest, as in a value spread over several fields, the whole line reads `***`. A locator the browser agent writes matches the page as the agent reads it: text that reads `***` matches nothing.
- The last four digits of a card shown alone are not the secret and stay visible. A value shorter than three characters is covered only while the field it was typed into keeps its mark.

## Constraints on what is not

- When the covers cannot be drawn, or the page changes twice while it is pictured, a `screenshot` step fails, and the run with it; mark it `optional` to skip it. A picture taken on failure or with `screenshots: steps` is left out, and the run ends as it would have.
- Not found: a value drawn as an image or on a canvas, inside another site's frame or a closed component, through a style, a placeholder or the choice shown by a closed list, written in another case, encoded otherwise than in an address (base64, an escaped string in a script's data), split across attributes, or with hidden text between its characters; a value spread over the fields of two forms, or over a form's fields and a field outside it. On such a page, take the picture before the secret is typed, or set `artifacts.screenshots` to `off`.
- A secret stays hidden on the page a click, a key or a fill opens from it when the request carried the value in its address or body (a search's results), until that page is left. A followed link, a `goto` or a script's own redirect does not keep it, nor does any page on WebKit. When that page has another origin, its picture is not covered for that secret.

## Prove it live

The run detail of `pay-supplier` shows a picture after the `fill` with the card field painted over.
