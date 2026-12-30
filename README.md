# Dead email address check

A GitHub Action that finds the email addresses in your files, such as `SECURITY.md`, and reports the ones that can no longer receive mail. No email is sent.

People leave and mailboxes get closed, but the address in your security policy stays. This tells you before a reporter's message bounces.

It uses [ValidEmail](https://validemail.net), a paid service. **Each address costs 1 credit per run.** New accounts get 10 free credits, once.

## Use it

1. Get an API key at [validemail.net](https://validemail.net).
2. Save it as a repository secret named `VALIDEMAIL_API_KEY`.
3. Add `.github/workflows/email-addresses.yml`:

```yaml
name: Email addresses
on:
  schedule:
    - cron: '0 6 1 * *' # once a month
  workflow_dispatch:

permissions:
  contents: read

jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: ReftechSoftware/validemail-action@v1
        with:
          api-key: ${{ secrets.VALIDEMAIL_API_KEY }}
          files: |
            SECURITY.md
            CODE_OF_CONDUCT.md
            docs/**/*.md
```

A schedule suits this better than every push: it uses fewer credits, and secrets are not given to pull requests from forks.

## Inputs

| Input | Default | |
|---|---|---|
| `api-key` | | Required. Your ValidEmail API key |
| `files` | | Files to read, one per line. Patterns such as `docs/**/*.md` work |
| `emails` | | More addresses to check |
| `ignore` | | Addresses or domains to leave out |
| `max-checks` | `20` | If more addresses than this are found, the run stops before it uses any credit |
| `fail-on-dead` | `true` | Set to `false` to only warn |

Set `files`, `emails`, or both. An address found several times is checked once. Example addresses (`example.com`), `noreply` addresses and `git@` are left out.

## Results

| Result | Meaning |
|---|---|
| Dead | The address cannot receive mail. The run fails |
| No clear answer | The mail server did not say. **This does not mean that the address is dead** |
| No problem found | Mail is accepted. Some domains accept mail for any name, so this is not proof that a person reads it |

The outputs `dead` and `unsure` hold addresses separated by commas, and `checked` holds the number of checks.

## Privacy

The addresses found are sent to the ValidEmail API, and they appear in the run's log. In a public repository, anyone can read that log.

ValidEmail's [privacy policy](https://validemail.net/Docs/privacy-policy) says how it handles them.

## Help

Open an issue here, or [contact ValidEmail](https://validemail.net/Home/Contact).

## License

MIT
