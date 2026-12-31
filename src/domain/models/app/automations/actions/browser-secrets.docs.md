# Browser Secrets

> Type a password or a one-time code into a site without writing it anywhere: where `$env` may appear, what is masked in the trace and the address, and what is refused.

Use when the person asks: "sign in to the portal with my password", "type the 2FA code from my authenticator", "make sure the password never shows in the logs".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
env:
  - { key: BASE_URL, secret: false } # may be read by a goto url
  - { key: PORTAL_PASSWORD }
  - { key: PORTAL_TOTP_SECRET }
automations:
  - name: portal-sign-in
    trigger: { type: manual }
    actions:
      - name: portal
        type: browser
        operator: run
        props:
          allowedHosts: [portal.example.com]
          steps:
            - { do: goto, url: '{{$env.BASE_URL}}/login' }
            - { do: fill, target: { label: Password }, value: $env.PORTAL_PASSWORD } # typed, recorded nowhere
            - { do: fill, target: { label: Code }, value: '{{totp $env.PORTAL_TOTP_SECRET}}' } # current six-digit code
            - {
                do: fill,
                target: { label: Reference },
                value: '{{trigger.data.reference}}',
                sensitive: true,
              } # *** in the trace
            - { do: press, key: Enter }
```

## Constraints on where a secret goes

- Values are filled in when their step runs, and read the trigger, earlier steps and `{{steps.<action>.extracted.<name>}}`.
- `$env` may appear only in a `fill` step's `value`. In any other field it refuses the app at start, naming the step.
- A `goto` `url` may read a variable declared `secret: false`, such as a base address. A secret or undeclared variable there refuses the app, in an automation or in an action template, including a value an automation passes to the template in `$vars`. While any variable is secret, a `goto` reading `$env` through `lookup`, `[…]` or `#each` is refused too: name the variable, as in `{{$env.BASE_URL}}`.
- A secret is typed only into a field the engine could mark first. When the field does not answer, or the page changes between marking and typing, the step fails and nothing is typed. Put a `waitFor` on the field before the `fill`.
- A key templated from trigger data lets that data choose which key `press` sends. Write the key out when it must not.

## Constraints on masking

- A value marked `sensitive: true` reads `***` in the trace.
- In `url`, the trace and an error, a secret variable's value of six characters or more shows `***`, as written or percent- or form-encoded. A value a site carries into its address stays hidden. While the page it was typed on is open, a shorter value is hidden too.
- An `extract` returns what the page shows: do not extract an element that repeats a secret.
- Screenshots and the page a model reads: **Browser Screenshot Masking**.

## Prove it live

`sovrium validate` refuses the app when `$env.PORTAL_PASSWORD` is moved into a `goto` `url`, naming the step. After a run, the trace shows `***` for the reference and no password.
