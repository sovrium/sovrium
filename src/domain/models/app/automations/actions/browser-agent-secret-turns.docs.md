# Browser Agent Secret Turns

> How a browser agent types a secret without the model ever seeing it: what one turn may hold, what ends the run with `agent_wrote_secret`, and the limits of hiding.

Use when the person asks: "the agent's sign-in stops after the email", "it says agent_wrote_secret", "can the AI read my password on the page".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env: [{ key: BANK_ID }, { key: BANK_PASSWORD }]
automations:
  - name: read-balance
    trigger: { type: manual }
    actions:
      - name: balance
        type: browser
        operator: agent
        props:
          goal: 'Sign in and report the current balance'
          startUrl: 'https://bank.example.com/login' # identifier and password on one page
          allowedHosts: [bank.example.com]
          credentials: { bankId: $env.BANK_ID, bankPassword: $env.BANK_PASSWORD }
          output: { balance: number }
```

## Constraints on a turn

- The model never reads the page a secret was typed into: it is shown the page that opens next, or the same address opened anew (a `GET`, cookies kept) when nothing left the page. The history behind it is forgotten, so going back does nothing.
- From the first credential it names, a turn holds only fills, choices and ticks, and at most one last click, key or address. Another turn is not played, and the model is asked again.
- An element of that turn not on the page before the credential is typed (a button named after what is typed) is not found: nothing is typed. If another page opens meanwhile, nothing more is typed, and the turn fails: the page changed after its elements were found.
- The model reads such a turn as one line, the number of its actions. Each action counts toward `maxSteps`; the trace keeps each with its status.
- A sign-in spread over several turns on one page (an identifier, then a password, then a code) no longer works, and a sign-in whose result shows only on the same page is seen on the page opened anew. Write it as **Browser Actions** steps that save a `session`, and start the agent from it.
- A field holding a typed secret takes only Enter, Tab, Shift+Tab or Escape; text goes in with a fill. On any field, only named keys are pressed (`Enter`, `Shift+Tab`, `Space`). A single character is not, nor the rest of its turn, whatever is held with it: the agent has no shortcut such as `Control+a`.

## Constraints on `agent_wrote_secret`

- A call that writes a value typed as a secret earlier in the run, on any page, in a locator, a value, an address or the answer, is not played and ends the run. Name the credential instead.
- A credential the model already wrote earlier, in any call and any case, is not typed: the run ends. From the first such call on, the trace keeps each action's verb without its values, address or error, and no failure screenshot is taken.
- A page opened by a request that carried a secret (a search's results) shows it as `***`; a later page is shown as the site wrote it.
- The host a credential is typed on receives it, can store it and show it later: the agent reads that page with the value hidden by value only (**Browser Screenshot Masking**).
- A later page listing every possible value of a short code typed earlier shows which one reads `***`. Do not run the agent with a short code on a page others can write to.

## Prove it live

The trace of `read-balance` lists the identifier and password fills in one turn, both as `***`, and the next page as the first one the model read after them.
