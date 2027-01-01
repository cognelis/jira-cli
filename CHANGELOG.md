# Changelog

## [Unreleased]

## [0.16.0] - 2027-01-01

### Added

- On macOS, select `/usr/bin/security` explicitly with `jira-cli config set credential-store security --migrate`. Switching between `keychain` and `security` keeps existing items in place. Before downgrading, run `jira-cli config set credential-store keychain --migrate` with the new version.

## [0.15.2] - 2027-01-01

### Fixed

- Accept Jira tokens up to 64 KiB at the hidden prompt and on stdin. Long tokens can be saved in macOS Keychain or in the private file store. A trailing LF or CRLF on stdin is excluded from the limit.

## [0.15.1] - 2026-12-22

### Fixed

- Keep both the parent and child of cascading select fields when exporting search results to CSV.

### Documentation

- Document `brew install cognelis/tools/cognelis-jira-cli` in both the English and Simplified Chinese READMEs.

## [0.15.0] - 2026-12-22

### Added

- Export JQL search results as spreadsheet-friendly CSV with `--format csv`. Choose the columns with `--fields` and use `--all` for Cloud or Data Center pagination. File exports keep the old file if a page fails.

## [0.14.0] - 2026-12-22

### Added

- Run `skills status --check` in CI. It keeps the full report and exits 1 if any selected Skill is missing, different or unreadable. Plain `skills status` keeps its existing exit behavior.

### Fixed

- Reject status, preview and installation reports that would overwrite managed Skill files. The check runs before writing to any selected target.

## [0.13.3] - 2026-12-16

### Fixed

- Check export destinations before running commands. Reject directories, special files and paths that conflict with configuration, locks or managed credentials. For pipes, redirect standard output instead of passing a FIFO as an output file.

## [0.13.2] - 2026-12-15

### Fixed

- Reject exports to the active config file before executing commands.
- Refuse premature final pages and conflicting Cloud cursors. Preserve large integer values in JSON and NDJSON exports.

## [0.13.1] - 2026-12-11

### Changed

- Declare the existing MIT license in both plugin manifests and the bundled Skill. Verify the license in the installed npm package.

## [0.13.0] - 2026-12-11

### Added

- List local Skill roots with `skills targets`. Use `skills install` or `skills status` with `--target agents`, a named client, or `--dir ROOT`. Preview installation with `--dry-run`. Existing `codex`, `claude` and default two-destination calls remain supported. `all` and `both` select only those two destinations. The bundled Skill now records the CLI version in `metadata.cli-version`. Older top-level `version` fields remain readable.

## [0.12.1] - 2026-11-30

- Ship the agent Skill in English for both Codex and Claude. The completion language setting continues to control shell descriptions.

## [0.12.0] - 2026-11-30

### Added

- Select `keychain` or private plaintext `file` storage for new logins. Changing the default keeps existing credentials bound to their current backend. Pass `--migrate` to copy, verify and switch managed tokens together. External token files and environment credentials stay externally managed. Confirm the file store in an interactive terminal.
- Interactive initialization defaults to both Skill targets and accepts `skip`. If optional Skill installation fails, the saved connection remains active and a warning gives the retry command.
- Skill status reports unreadable files. Installation inspects all selected targets first, rejects symlinked managed directories and files, and preserves additional user files. The bundled guide and both READMEs cover credential migration, retry and maintenance.
- Align English and Chinese zsh descriptions for common commands, options, configuration keys, output formats and Skill targets. Enum descriptions are display-only.

- Install the bundled Skill as a local Codex or Claude plugin from the checkout. Both plugins use the same canonical Markdown as the CLI.

## [0.11.0] - 2026-11-30

### Changed

- Align machine results with the other CLIs. Migrate numeric output schema 1 and `ok` to string `schemaVersion: "1"`, dotted `command`, `data`, `meta.warnings`, structured stderr and exit codes. Read named rows from `data.profiles[]` and selection from `data.current`. The local config file keeps its existing schema.
- Generic `--out-file` now silently exports any public command, including completion scripts and Skill Markdown. Existing `--out` keeps its file receipt. Add `--config-file`, `--json`, `--output raw|text` and `--timeout-seconds`; standalone version flags print the bare version.
- In Skill installation and status results, `path` identifies the Skill directory. Use `filePath` to read the Markdown file directly. File differences are relative to the directory.
- New profiles support dots and descriptions. Select a default explicitly after adding one or pass `--activate`. Removing the current profile clears the selection. Missing profiles and corrupt configurations now exit with code 3.

### Added

- Diagnostic reports include checks for configuration, server information and identity. Read the `doctor` report on stdout and check its exit code, including on failed checks.
- Named interactive initialization, retry/edit/cancel on verification failure, a choice of Skill installation targets, and `auth login --token-stdin [--no-verify]` for existing macOS profiles.
- `config set default-profile NAME`, installed and bundled Skill versions, and offline previews independent of a corrupt implicit configuration.

## [0.10.0] - 2026-11-30

### Added

- Choose English (default) or Chinese completion descriptions during `init`, or change them with `config set language en|zh`.

## [0.9.1] - 2026-11-30

### Fixed

- Show each zsh completion candidate on its own line, including enum values and saved profiles. Expand the bundled Skill with examples for selecting a target, reading data, pagination, export, and troubleshooting.

## [0.9.0] - 2026-11-30

### Added

- Preview data requests without credentials and save output with --out-file (alias of --out). Group described zsh candidates and add PowerShell and Elvish completion.

## [0.8.0] - 2026-11-30

### Added

- Add Skill installation and status, profile update/remove, auth login/check/logout, config path, scoped help, Bash/Fish completion and --output/--raw. Keep skills show available as skill show.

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
