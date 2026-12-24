# Checking a Bundle Before Opening It

> See who published a bundle and what code it runs before opening it, then open exactly the bytes you checked.

Use when the person asks: "is this starter safe to open?", "who made this bundle?", "does it run any code?", "open it only if it's the same file I approved".

## Operation

```console
$ sovrium init --from-bundle https://example.com/s/crm --inspect --json
{"host":"example.com","name":"crm","size":184233,"sha256":"…","verdict":"verified","containsDemoData":true,"containsCode":[{"automation":"on-new-lead","step":"postToSlack"}],"file":"/tmp/sovrium-bundle-x1Yz/crm.tar.gz"}
```

```bash
sovrium init --from-bundle /tmp/sovrium-bundle-x1Yz/crm.tar.gz ./crm --expect-sha256 119d9c2f…
```

- `--inspect` runs every check, writes no project, and prints one JSON object. `host` is `null` for a file on disk, `size` is compressed bytes, and `containsCode` lists every step that runs code. `file` is the downloaded archive, kept in its own temporary directory.
- Inspect, get approval, then import the kept file with `--expect-sha256` set to the inspected sha256. A different archive is refused, and nothing is downloaded twice.
- Opening without these flags: **Opening a Bundle** ([cli-init-from-bundle](/en/docs/cli-init-from-bundle)).

## Who published it

The binary carries the public keys of the publishers it trusts, and prints the verdict before creating the project:

- A signature by a trusted key, which checks out: **Verified publisher**. It imports, and says who signed it.
- No signature: **Unverified**. It imports, with a warning.
- A signature by a key this binary does not know: **Unverified**. It imports, with a warning.
- A signature by a trusted key that does not check: **Refused**. Nothing is written.

## Constraints

- The verdict says who published the bundle, not whether it is safe; every bundle goes through every check.
- An unreadable signature file is refused too.
- When the config has an automation `code` step, which runs TypeScript on every trigger, the line under the verdict names each automation and step. Read them before you start the project.
- A refused bundle under `--inspect` prints `{"verdict":"refused","reason":"…"}` and exits `1`.

## Prove it live

`--inspect --json` prints a `verdict` and a `sha256`; the import pinned with `--expect-sha256` writes `.sovrium-template.json` with that same `sha256`.
