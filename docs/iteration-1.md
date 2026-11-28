# Iteration 1 — 2026-11-28

Prepared patch version: **0.1.1**. The source repository could be read but not written by this session.
Implementation and validation were performed in a scratch copy; this report does
not assert that the patch has already been applied to the user's repository.

## Evidence and changes

| Reproduction on 0.1.0 | Prepared fix |
| --- | --- |
| `config set` without flavor saved an Atlassian Cloud URL as datacenter/bearer, while an environment connection inferred cloud/basic | Share the existing hostname inference; keep explicit flags and saved profiles authoritative |
| Invalid pagination values such as string `total` or numeric `nextPageToken` could be treated as the last page | Reject malformed present metadata; accept absent optional metadata and valid empty final pages |
| A token-file path pointing to a named pipe waited indefinitely at open | Open nonblocking before checking the actual descriptor's file type; reject special files promptly |
| Real private-host probe reported only generic NETWORK_ERROR | Preserve code and exit 4; add a safe reason and targeted DNS/timeout/TLS/connection hints |

Before changing implementation, 24 new cases produced **20 failures and 4 passes**.
The named-pipe case ran in an isolated child and exceeded its 1.5-second deadline.
After fixes, **81 tests passed, 0 failed**, with 215 assertions; strict typechecking passed.

The npm tarball was installed into clean temporary directories and exercised under
Node **26.7.0** and **22.22.2**. Both completed **22 mocked fetch requests** and checked
Cloud inference, pagination refusal, file preservation and FIFO rejection through
the installed CLI. This validates the artifact and protocol handling, not networking.

The live-check harness itself was also tested with injected transport: all six
checks completed; a separate missing-credential run stopped at doctor with
AUTH_REQUIRED and nonzero exit. Neither run printed token values or task bodies.

## Live/environment observations

- No Jira config file or JIRA_* credentials were available in this session.
- A read-only, explicitly anonymous `doctor` probe against the test site
  failed with `NETWORK_ERROR`, `reason=dns`, and exit 4 after the diagnostic fix.
  No issue or comment content was retrieved, and no authentication was verified.
- Default `npm run test:package` still failed at loopback listen with EPERM.
- A repository write probe was denied with EPERM. The original files were left intact.

`npm run test:live -- --issue KEY_OR_URL --profile NAME` is provided for the host
environment after configuring credentials. It performs six read-only checks and
reports timings/counts without retaining task bodies. It stops on failure; mocked
transport results are never labelled as a successful real Jira test.

## Compatibility

Product version increments once from 0.1.0 to 0.1.1. JSON schemaVersion stays 1.
`error.reason` is additive; existing NETWORK_ERROR and exit 4 contracts remain.
Existing profiles are not silently rewritten. If an old profile chose the wrong
deployment type, correct it explicitly with `config set ... --flavor cloud --overwrite`.
No Jira writes, credential reuse/import, global installation, commit, tag, push or
publication were performed.
