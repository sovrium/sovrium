# Browser Safety

> Hold a browser run to the hosts it lists, and make the click that commits something happen at most once, with a person's go when asked.

Use when the person asks: "never submit the order twice", "ask me before it submits", "the browser must only go to the supplier's site", "it says outcome_unknown".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
automations:
  - name: place-order
    trigger: { type: webhook, method: POST }
    actions:
      - name: supplier
        type: browser
        operator: run
        props:
          allowedHosts: [shop.example.com] # every request the browser makes, checked again after each redirect
          idempotencyKey: 'order-{{trigger.data.orderId}}' # one submission per key
          steps:
            - { do: goto, url: https://shop.example.com/order }
            - { do: fill, target: { label: Quantity }, value: '{{trigger.data.quantity}}' }
            - do: click
              target: { role: button, name: Place order }
              irreversible: true # never retried
              confirm:
                { message: 'Place the order for {{trigger.data.quantity}} units?', timeout: 2h }
            - { do: extract, target: { testId: reference }, as: reference }
```

## Constraints on hosts

- With a Chrome Sovrium starts, every request and every connection the browser makes during a run goes only to hosts in `allowedHosts`, checked again after each redirect: pages, what they load, and addresses a page names to be loaded ahead of a visit. Sovrium connects to the address it checked, or goes through your outbound proxy.
- With a Chrome reached through `BROWSER_CDP_URL`, or one that follows the machine's own proxy settings (**Env Vars: Browser Limits**), the list holds the pages a run opens and the requests they make while open. Give that Chrome a network with no route to private ranges.
- Private-network addresses are refused unless the operator allows them (**Env Vars: Outbound**).
- A written-out `goto` to an unlisted host refuses the app at start; one filled in from run data fails with `host_not_allowed`.
- On Chrome, WebRTC, WebTransport, new windows and service workers to other hosts are unavailable. A site needing a video call does not get one.
- On Chrome, a click that leads to a file download fails with `navigation_not_document`, and dialogs are answered: `alert` accepted, `confirm` answered no, `prompt` empty.
- On the desktop app's WebKit, `allowedHosts` holds the pages a run stands on, not the requests they make. The address a `goto` opens is checked, then the page's address just before each click or key press, in the same instant as typing, choosing, attaching a file or reading a value from the page, and again where each step ends. A step that finds the page on another host, or cannot establish its address, fails with `host_not_allowed`. Holding a page's requests, and WebRTC with it, needs Chrome.

## Constraints on submitting once

- `irreversible: true` marks the click that commits something: it is never retried, and a failure after it reads `outcome_unknown`.
- `idempotencyKey` skips a run whose key already went through, answering the stored `reference` with `skipped: already-submitted`.
- The key is held once the irreversible click's element is found. A run failing before that leaves it free.
- A key whose run stopped after the click without confirming answers `outcome_unknown` and submits nothing: check the site.
- `confirm` on an irreversible click asks a person first, with a screenshot of the filled form. Rejected or unanswered within `confirm.timeout`, nothing is submitted. On the desktop app's WebKit, the page's address is checked again when the click is approved.
- `confirm.timeout` is never longer than `BROWSER_HOLD_MAX_MS`.

## Prove it live

Run `place-order` twice with the same `orderId`: the first pauses for the confirm and, once approved, submits; the second opens no page and answers `skipped: already-submitted` with the same `reference`.
