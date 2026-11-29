# Changelog

## [Unreleased]

## [0.7.0] - 2026-11-29

### Changed

- Render the text of Cloud ADF status nodes in issue and comment views and Markdown exports.
- Ship an offline Jira Agent Skill (`jira-cli skills show`) and linked English and Simplified Chinese guides.

## [0.6.0] - 2026-11-28

### Changed

- On macOS, `init` now asks for the Jira base URL and profile name before
  requesting credentials. It uses the appropriate REST version to verify login
  and rejects an existing name bound to a different site. Upgrading requires
  no migration or reauthentication for existing Keychain profiles.
- Public examples and validation reports use generic sites and issue keys.
  Package metadata and contributor guidance omit the personal email address.

## [0.5.1] - 2026-11-28

### Fixed

- `npm pack` builds the Node CLI before creating the tarball, including on a
  clean checkout. Package installation tests now exercise that same pack hook.
- `npm publish --dry-run` can run the installation tests: only their temporary
  local pack and install operations opt out of the outer dry run.

## [0.5.0] - 2026-11-28

### Added

- `jira-cli profile` lists saved connections and marks the default. The
  `list`, `show`, `add` and `use` subcommands share existing configuration
  with `config` and support offline zsh completion.

## [0.4.3] - 2026-11-28

### Changed

- Search results use the same issue headings as the detail view, with compact
  status, assignee and priority metadata. Doctor groups site and identity
  information using the same terminal styling.

## [0.4.2] - 2026-11-28

### Changed

- Issue and comment views highlight the issue key and comment authors, align
  metadata, and indent multiline bodies. Terminal styling respects `NO_COLOR`
  and `TERM=dumb`. Exported text stays free of ANSI escapes.

## [0.4.1] - 2026-11-28

### Changed

- zsh completion menus describe commands, subcommands and options in Chinese.
- Terminal issue details and comment lists share a plain-text comment layout,
  show readable Jira links and timestamps with offsets, and distinguish embedded
  previews from a complete comment collection.

## [0.4.0] - 2026-11-28

### Added

- Offline zsh completions for commands, options, formats and local profile names.
- Human-readable CLI output and live-check reports in interactive terminals.
  Use `--format json` to retain the previous terminal output. Pipes, redirects
  and default file output continue to use JSON.

## [0.3.0] - 2026-11-28

### Added

- On macOS, `jira-cli init` prompts for a Jira username and a hidden API token,
  verifies the account and activates a preset profile with a macOS Keychain
  credential. Subsequent commands and live tests can use it without re-entry.
- Existing file and environment credentials remain supported. Re-run init to
  switch a same-site file-backed profile to Keychain. Older CLI versions cannot
  read profiles containing the new Keychain reference.

## [0.2.0] - 2026-11-28

### Added

- Repository live checks accept `--extended` to compare manual single-comment
  pages with automatic pagination and validate metadata on a separate visible
  issue with attachments. Existing profiles work for both modes.

## [0.1.2] - 2026-11-28

### Fixed

- `doctor` requires an account identifier from `/myself` before reporting an
  authenticated identity. A malformed successful response returns `INVALID_RESPONSE` (exit 5).
- HTTP 401 recovery hints identify the selected authentication mode and the
  corresponding configuration to check.
- The live runner marks each check successful only after validating its output.
  An empty or mismatched exact-key search now fails at that step with exit 1.
  Failure summaries retain the CLI code, HTTP status and recovery hints while
  omitting server-supplied error messages.
- Documented one-off authentication without a profile and corrected the setup
  example for a Jira Server deployment.

### Validation

- A user-run authenticated live check on Jira Server passed all six
  checks for a visible issue with a Jira username and site-issued API token via Basic auth.

## [0.1.1] - 2026-11-28

### Fixed

- `config set` now uses the same Cloud host inference as environment-based
  connections. Explicit `--flavor` still wins; existing saved profiles are unchanged.
- Reject malformed pagination metadata instead of reporting a truncated page as
  complete. Valid absent optional metadata and empty final pages remain supported.
- Reject credential FIFOs promptly instead of blocking before the regular-file check.
- Network failures retain `NETWORK_ERROR` / exit 4 and now include an optional
  `error.reason` (dns, timeout, tls, connection, network) with actionable hints;
  raw exception messages and credentials are never included.

### Validation

- Reproduced failures before fixes, extended installed-package tests for Cloud
  inference, malformed pagination and named-pipe credentials, and retained the
  separate real HTTP and mocked transport smoke modes.

## [0.1.0] - 2026-11-28

### Added

- Initial read-only Jira CLI: issue URL/key/ID retrieval, JQL search, comments,
  attachment metadata, projects, custom fields, transitions, whoami and doctor.
- Data Center REST v2 and Cloud REST v3 with enhanced search, query-bound cursors,
  bounded pagination, JSON/NDJSON output, and a readable Markdown issue view.
- Named profiles, PAT/basic authentication from environment or restricted token
  files, HTTPS checks, redirect refusal, bounded retries and redacted errors.
- TypeScript/Bun build with zero runtime dependencies, regression tests and an
  npm tarball installation smoke test with HTTP and injected-transport modes.

### Limitations

- First release does not mutate Jira or download attachment binaries. Cloud ADF
  is retained in JSON; Markdown is a lossy text view. Expanded changelog and
  embedded comments are not asserted to be complete.
- Tested with Data Center/Cloud fetch fixtures. Loopback HTTP listening was
  denied in the implementation sandbox; the normal HTTP smoke script remains
  available for a host run. The private Jira host was not reachable, so
  production version, authentication and issue permissions remain unverified.
