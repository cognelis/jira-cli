# jira-cli

**English** · [简体中文](README.zh-CN.md)

Read Jira issues, comments, projects, and JQL results from a terminal or CI. The CLI uses REST v2 on Jira Server/Data Center and REST v3 on Cloud. It has no runtime dependencies and only performs read operations.

## Quick start

On macOS and Linux, install with [Homebrew](https://github.com/cognelis/homebrew-tools) to include Bash, Zsh and Fish completions. The formula is named `cognelis-jira-cli` and installs `jira-cli`. It can coexist with the Homebrew core formula that provides `jira`.

```sh
brew install cognelis/tools/cognelis-jira-cli
jira-cli --version
```

Alternatively, install with npm using Node.js 22 or later.

```sh
npm install -g @cognelis/jira-cli
jira-cli --version
```

Before connecting, you can [generate an offline request plan](#offline-preview-and-file-output) without a profile or credentials.

On macOS, run the interactive setup, enter your Jira URL, choose a profile name, and enter your username and Jira token at the masked prompt. The CLI verifies your identity before saving the token to Keychain. Replace the example issue key with one you can read.

```sh
jira-cli init
jira-cli doctor
jira-cli issue get DEMO-101
```

## Everyday CLI commands

| Task | Commands |
|---|---|
| Get help or the version | `help`, `help profile`, `version`, `--version` |
| Set up and diagnose | `init`, `doctor` |
| Manage a profile | `profile add/update/list/show/use/remove` |
| Check authentication | `auth status` inspects local settings. `auth check` verifies identity with the service. Use `auth login/logout` to manage the saved credential. |
| Inspect configuration | `config path`, `config show`, `config use NAME`, `config set` (settings vary by CLI) |
| Read or maintain the Agent Skill | `skill show` prints bundled Markdown. `skill status/install --target NAME` inspects or refreshes installed copies. The plural `skills` works too. |

Prefix each command with `jira-cli`. For example, `jira-cli skill show` works before login. Use `jira-cli profile list --output json` in a script and `jira-cli completion zsh` for shell completion.

`auth login --profile NAME` prompts for the saved profile’s Basic or Bearer credential. Changing its host or login identity detaches the old credential. Logout leaves externally managed files and environment variables intact. Use `--raw` to emit only the JSON data. Use `completion bash`, `completion fish`, or `completion zsh` for your shell.

### Scripting quick reference

| Command | Result to read |
| --- | --- |
| `jira-cli --version` | Bare package version. |
| `jira-cli version --json` | Package version in `.data.version`. |
| `jira-cli profile list --json`, `jira-cli config show --json` | An empty configuration returns `.data.current` as `null` and `.data.profiles` as `[]`. |
| `jira-cli skills status --json` | Read `.data[].status` for each installation. A `missing` entry can accompany exit code 0 when inspection succeeds. |

## Authentication and profiles

List saved connections with `jira-cli profile`, inspect one with `profile show NAME`, or change the default with `profile use NAME`. Use `--profile NAME` to select it for a single command. Run `auth status` to inspect the local credential source and `doctor` to verify the server and authenticated identity. To rotate a macOS token, run `init` again for the same site and profile.

On other platforms or in CI, inject a dedicated Jira token using `JIRA_TOKEN` or set `JIRA_TOKEN_FILE` to an absolute path to a regular, owner-only (0600) file. Set `JIRA_BASE_URL`, `JIRA_FLAVOR`, `JIRA_AUTH` and, for Basic authentication, `JIRA_USERNAME`. Keep secrets in the runner's secret store. The CLI accepts no token argument. Configure a profile for each site so credentials stay bound to the intended host.

### Choosing and migrating credential storage

`jira-cli config show --json` reports the default in `data.credentialStore`. Each saved profile has its own `credentialStore`, or `null` when it has no managed credential. The default is `keychain` (macOS). In an interactive terminal on a POSIX system, choose `file` if owner-only plaintext storage is appropriate. Confirm the prompt yourself. Managed files are stored in `<config-file>.credentials/` with mode 0600 under a 0700 directory.

```sh
jira-cli config set credential-store file
jira-cli auth login --profile work
jira-cli config set credential-store keychain --migrate
jira-cli --profile work auth status
```

On macOS, `jira-cli config set credential-store security --migrate` selects `/usr/bin/security` for new and existing logins. Jira's `keychain` option already uses the same tool. Switching between them keeps the original items and reports `migrated: 0`. Tokens in managed files are copied and verified. Before downgrading to a version without this option, switch back with `jira-cli config set credential-store keychain --migrate`.

The hidden prompt and `--token-stdin` accept tokens up to 64 KiB, excluding the final line ending. For secrets that exceed the macOS `security` command buffer, the CLI uses `/usr/bin/osascript` to write directly to the same Keychain through Security.framework. macOS may ask you to approve access.

Changing the default applies to future logins. Existing managed tokens keep using their saved backend until you request `--migrate`. Migration verifies each new copy before switching profiles, then removes retired copies. It preserves the current profile. An interrupted cleanup can be retried by repeating the configuration command after restoring store access. The receipt includes `credentialStore` and the count `migrated`. JIRA_TOKEN, JIRA_TOKEN_FILE and user-supplied token files stay externally managed. `auth status` only inspects the effective source. Use `auth check` to verify identity with Jira.

Cloud generally uses Basic authentication with an account email and API token. Data Center may use Bearer with a native personal access token. On macOS, `init [NAME]` selects an existing or new profile, completion language, and optional Skill target (both agents by default, or choose `skip`). If optional Skill installation fails after login, the profile stays active. The warning gives the exact `skills install --target` command to retry. It verifies the account before saving, offers retry or edit on failure, and activates the saved profile. New sites use Basic authentication. Existing Bearer profiles retain their authentication mode. For an existing profile use `auth login --profile NAME --token-stdin` to pipe a single token into the selected managed store, optionally with `--no-verify`. Saved Basic profiles need a username. For a scoped Cloud token, configure the gateway URL and the corresponding browser site:

```sh
jira-cli profile add cloud --base-url https://api.atlassian.com/ex/jira/CLOUD_ID \
  --site-url https://example.atlassian.net --flavor cloud --auth basic --username me@example.com
# Skip login if CI already injects JIRA_TOKEN.
jira-cli --profile cloud auth login
jira-cli --profile cloud whoami
```

Replace `CLOUD_ID` with your Cloud ID. The CLI recognizes `*.atlassian.net` and `api.atlassian.com` as Cloud. Select `--flavor cloud` explicitly for a custom Cloud domain. Settings resolve from command arguments, environment, saved profile, then defaults. Override the config path with `--config-file FILE`, `--config FILE` or `JIRA_CONFIG`. Use `JIRA_PROFILE` to select a profile by environment.

### Connection diagnostics

`jira-cli doctor --json` writes `.data.healthy` and `.data.checks` to stdout even when a check fails. With `--out-file report.json`, a failed check leaves the previous file intact, keeps stdout empty, and writes the error to stderr. Check the exit code in either case.

## Read issues

| Task | Command |
|---|---|
| Read issue details | `jira-cli issue get DEMO-101` |
| Limit fields | `jira-cli issue get DEMO-101 --fields summary,description,customfield_10001` |
| Export a readable copy | `jira-cli issue get DEMO-101 --format markdown --out issue.md` |
| Find an exact issue | `jira-cli search 'key = DEMO-101'` |
| Read all visible comments | `jira-cli comment list DEMO-101 --all` |
| Inspect attachment metadata | `jira-cli attachment list DEMO-101` |
| List available transitions | `jira-cli issue transitions DEMO-101` |
| Discover projects and fields | `jira-cli project list`, `jira-cli project get DEMO`, `jira-cli field list` |
| Read bundled Agent instructions offline | `jira-cli skills show` |

Issue commands also accept an issue ID or a same-site browse URL. JSON preserves original field values and Cloud ADF. Markdown is lossy. Embedded comments and expanded changelogs can be partial. Use the dedicated comment command for complete visible comments. Attachment commands return metadata only.

## Output, pagination and errors

Cloud ADF status labels are included in readable text and Markdown. For structured attributes such as color, read JSON.

Export a spreadsheet with `jira-cli search 'project = DEMO ORDER BY key' --fields summary,status,assignee --all --format csv --out-file issues.csv`. CSV starts with the issue key and follows the field IDs in order. It uses display names, joins lists, flattens ADF and prefixes formula-like text with an apostrophe. Missing values are empty. A single page reports its continuation on stderr. Use JSON to preserve field structures.

Terminals default to text, pipes and files to JSON. Use `--format json` for the versioned envelope, `--format ndjson` for lists, or `--format markdown` for issue details. A successful `--out` atomically replaces its target. An API failure preserves the existing file. NDJSON writes one record per line and pagination notices to stderr after the operation succeeds.

Use `--out-file` or `--out` with a regular file outside managed credential storage. Both reject the active configuration and its lock. Contradictory final-page metadata fails with `INVALID_PAGINATION` before export. JSON and NDJSON preserve large integer tokens. Use a precision-aware parser when consuming them.

A list returns one page by default. `--limit` sets page size (1–100); use `--all` to follow pages or pass the complete opaque `data.nextCursor` to `--cursor` with the same query, fields and connection. The default limit for automatic traversal is 100 pages (`--max-pages` accepts 1–1000). If more pages remain at the cap, the command exits 5 (`PAGE_LIMIT`), emits no partial list and preserves any existing output file. Large queries can be consumed one page at a time. The Data Center project list is unpaged.

Errors go to stderr. Exit codes are 0 for success, 2 for invalid arguments or local file operations, 3 for a missing profile, invalid saved configuration, authentication or permission errors, 4 for network failures, and 5 for server, protocol or pagination failures. Network errors distinguish DNS, timeout, TLS and connection problems. Requests have a 10 MiB response limit and a configurable timeout (`--timeout` or `JIRA_TIMEOUT`). Transient HTTP failures use bounded retries. The client rejects cross-site issue URLs, redirects and plain HTTP except on loopback.

## Agent Skill

The default installs to the shared `~/.agents/skills/` directory and Claude Code’s `~/.claude/skills/`. Both `all` and `both` select just these two destinations. Set `CLAUDE_CONFIG_DIR` to use its `skills/` subdirectory for Claude. The `skill` alias also works.

```sh
jira-cli skills targets
jira-cli skills install --target agents --dry-run
jira-cli skills install --target agents
jira-cli skills install --target trae-cn
jira-cli skills install --dir "$PWD/.agents/skills"
jira-cli skills status --dir "$PWD/.agents/skills" --check --json
```

Use `--check` in CI. It exits 0 when every selected Skill is `current`, or 1 with the full report if any is missing, different or unreadable. Without this flag, a completed inspection still exits 0. Save status, install and preview reports separately from managed files.

- `agents`, `codex`, `cursor`, `gemini`, `copilot`, `opencode`, `kimi` and `qwen` share a directory. Other local agents that read this directory can see the same files. `skills targets` lists names and resolved roots without probing for installed clients.
- `claude`, `antigravity`, `trae`, `trae-cn`, `codebuddy`, `hermes`, `qoder` and `windsurf` use dedicated directories. Select them individually when needed to avoid duplicate discovery.
- `--dir ROOT` writes only to `<skill-name>/` under that root. Relative paths work. Omit `--target` and pass the same root again to check or refresh it.
- `skills install --dry-run` compares files without installing them. Its JSON command is `skills.plan`. Review differences before dropping `--dry-run`. Installation replaces edited managed files and preserves extra files. Reload the agent afterward. `current` means the files match the bundle.

The bundle records its CLI version in `metadata.cli-version`. Older copies with a top-level `version` remain readable.

Run `jira-cli skills show` to read the bundled Markdown instructions offline. Install the bundled guide with `jira-cli skills install --target codex` (or `claude` or `all`). Run `skills status` to compare installed copies. Both commands return the skill directory in `path` and the full Markdown filename in `filePath`. Status includes bundled and installed versions. `missingFiles`, `changedFiles` and `unreadableFiles` are relative to `path`. Installation preflights every selected target and replaces only the bundled file. Local edits to `SKILL.md` are replaced on an explicit install, while additional files remain yours. Symlinks in a managed directory or at `SKILL.md` are reported as unreadable.

To install the bundled Skill as a plugin from this checkout, run `codex plugin marketplace add "$PWD"` then `codex plugin add jira-cli@jira-cli`, or `claude plugin marketplace add "$PWD"` then `claude plugin install jira-cli@jira-cli`. Both plugins use the same guide as `jira-cli skills install`. The CLI must be on PATH.

## Shell completion

To keep zsh completion across sessions, save the generated function in a user-owned directory:

```zsh
mkdir -p ~/.zsh/completions && jira-cli completion zsh --out-file ~/.zsh/completions/_jira-cli
```

If this directory is new to your `fpath`, add this line to `${ZDOTDIR:-$HOME}/.zshrc` before the existing `compinit` call or the framework that runs it:

```zsh
fpath=(~/.zsh/completions $fpath)
```

If your startup file does not initialize completion yet, add `autoload -Uz compinit && compinit` immediately after that line. Open a new zsh, type `jira-cli ver` and press Tab to complete `version`. If a cached setup misses the new function, run `autoload -Uz compinit && compinit` once in that shell. Regenerate the file after upgrading the CLI.

For the current zsh session only, run `autoload -Uz compinit && compinit`, then `source <(jira-cli completion zsh)`. The CLI also generates completion for bash, fish, powershell and elvish.

Completion descriptions default to English. Choose English or Chinese during `jira-cli init`, or run `jira-cli config set language zh` later. Use `en` to switch back and `jira-cli config show` to see the setting. The language applies to all profiles in this CLI.

If Tab still does not complete, check `print -rl -- $fpath` for the directory and `bindkey '^I'` for the Tab binding.

## Development and live verification

Development and packaging use Bun and Node.js 26. In a checkout, run:

```sh
bun install --frozen-lockfile
bun run check
bun run build
npm run test:package
npm run test:live -- --profile work --issue DEMO-101 --extended
```

The live script uses the selected Jira profile. Its six base checks cover doctor, issue details, exact search, comments, attachment metadata and Markdown. Extended mode checks one-comment pages (choose an issue with 2–5 visible comments) and metadata from another accessible issue with an attachment. A mocked transport package check is available via `npm run test:package -- --mock-transport`. Only the live script verifies a real Jira instance.

[API design](docs/api-research.md) · [Contributing and releases](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [Prior live results](docs/iteration-2.md)

## Offline preview and file output

In 0.11, structured results use `{"schemaVersion":"1","command":"profile.list","data":{},"meta":{}}`. Read warnings from `meta.warnings`. Check the exit code and `error.code` on stderr in place of the old `ok` field. The local configuration file keeps its numeric schema version. `profile list` and `config show` expose `data.current` and `data.profiles[]` with a `name` per row. Use `config use NAME`, `profile use NAME`, or `config set default-profile NAME` to choose a default after adding a profile. You can also pass `--activate` when adding it. Removing the current profile clears the selection. New names use 1–64 ASCII letters, digits, dots, underscores and hyphens, starting with a letter or digit.

Use `--json` for the envelope, `--output raw` or `--raw` for just its data and `--output text` for a readable view. A standalone `--version`, `-V`, or `-v` prints the version number. Set the request timeout in seconds with `--timeout-seconds N` or the existing `--timeout N`. Missing profiles and invalid saved configuration exit with code 3.

`--out-file PATH` works on all public commands. It creates parent directories and atomically replaces the file on success, with empty stdout. Completion scripts and Skill Markdown retain their original bytes. Scripts that need the previous file receipt can use `--out PATH` on data commands.

The plan shows the first HTTP request for the selected Jira flavor. Export live lists with --all to follow pagination.

Preview the request offline.

```sh
jira-cli --dry-run search 'project = DEMO' --limit 20 --out-file plan.json
```

With a configured connection, run the query and save its result.

```sh
jira-cli search 'project = DEMO' --limit 20 --out-file result.json
```

For Tab completion, see [Shell completion](#shell-completion).

## License

The project's original code and documentation are available under the [MIT License](LICENSE). Upstream code and third-party components retain their original licenses and copyright notices.
