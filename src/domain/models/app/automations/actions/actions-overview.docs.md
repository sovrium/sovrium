# Automation Actions Overview

> The action model (a type and an operator selecting the operation, and a props object carrying its inputs), plus the base properties every action accepts.

Use when the person asks: "what can an automation do", "after the signup, fetch the user from our API", "retry the call if it fails", "keep going even if that step breaks".

## Operation

`add_automation` writes an automation whose one action sends an email (`do: email`) or sets a detail of the record (`do: set`). Every other action, and a second step: edit the config below.

```bash
sovrium op add_automation --json '{"name": "Stamp paid", "entity": "Invoices", "when": "changed", "if": [{"detail": "Status", "is": "equal-to", "value": "Paid"}], "do": "set", "set": {"detail": "Paid on", "value": "today"}}'
```

## Config

```yaml
auth: { strategies: [{ type: emailAndPassword }] } # an auth trigger needs sign-in
automations:
  - name: enrich-signup
    trigger: { type: auth, events: [signUp] }
    actions:
      - name: fetchUser # later steps read {{fetchUser.result}}
        type: http # the family
        operator: get # the operation, which decides the shape of props
        props: { url: 'https://api.example.com/users/{{trigger.data.userId}}' }
        timeout: 10000 # 1000 to 900000 ms, the whole action
        retry: { maxAttempts: 3 }
        continueOnError: true
```

<!-- sovrium:options ActionBaseSchema -->

## Constraints

- Every action has a `type` (the family, and so the capability), an `operator` (the operation within it, which decides the shape of `props`) and `props`, its inputs, whose string values interpolate template variables. `ref` is the one action with no operator.
- Steps run top to bottom unless a branch or loop moves the run.
- `name` is required and matches `^[a-zA-Z][a-zA-Z0-9_]*$`: later steps read the output as `{{name.result}}`.
- `timeout` fences the whole action; a `props.timeout` fences the handler's own call. The smaller wins.
- There is no per-action `condition`. Use `filter/continue` to stop or skip on a condition, and `path/branch` to route into named branches (**Flow Control Actions**).
- A step used by several automations is declared once in the top-level `actions` array and called with `$ref` (**Reusable Actions**).
- `instance` and `app` are off unless the host enables them; `computer` is on in the desktop app and off on a server unless the operator enables it.

## Constraints on the families that move data

- `data`: set, aggregate, sort, limit, deduplicate, merge, split, compare, lookup (**Data & State Actions**); parseCsv, splitOut, lineItems, parseXml, buildXml (**Parsing & Joining Data**).
- `state`: get, set, increment, delete, list, filterNew (**State Actions**).
- `filter`: continue. `path`: branch (**Flow Control Actions**). `loop`: each, repeat (**Loop Actions**). `flow`: goto, stop (**Jump Back & Stop**), commit.
- `crypto`: hash, hmac, sign, verify. `digest`: collect, release (**Crypto & Digest Actions**).
- `date`: format, parse, now (**Date Actions**); add, subtract, diff, startOf, endOf (**Date Arithmetic**).
- `automation`: call, return (**Sub-Workflow Actions**). `approval`: request. `delay`: wait, queue, webhook (**Approval & Delay Actions**).
- `code`: runTypescript (**Code Actions**). `ref` (**Reusable Actions**).
- Every other family: **Action Families**.

## Prove it live

`sovrium validate` names the step, the family and the accepted properties of any action it refuses. `sovrium automations test enrich-signup --input run.json` lists `fetchUser` in the run with its status and output.
