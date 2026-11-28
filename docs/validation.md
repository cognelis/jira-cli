# Initial validation — 2026-11-28

Product version: **0.1.0**. Runtime used: Node 26.7.0, Bun 1.4.2, macOS arm64.

| Check | Observed result |
| --- | --- |
| `bun install --frozen-lockfile --ignore-scripts` | Passed; six installed packages verified against the lockfile |
| `bun run typecheck` | Passed, including test sources |
| `bun test` | 57 passed, 0 failed, 175 assertions |
| `bun run build` | Passed; Node ESM bundle generated |
| `npm run test:package -- --mock-transport` | Passed; packed, installed offline in a fresh directory, then ran the installed CLI with Node; 21 fixture requests |
| `python3 scripts/release.py prepare minor` | Run once: 0.0.0 → 0.1.0 |
| `python3 scripts/release.py check` | Passed |
| Installed/built CLI `version` | Reports 0.1.0, output schemaVersion 1 |
| `npm run test:package` (real loopback HTTP) | Blocked by sandbox: listen EPERM on 127.0.0.1 |
| Private Jira serverInfo probe | Blocked: the test site did not resolve in this execution environment |

The package test executes the installed artifact, including parser, configuration,
serialization, pagination and output handling. Its mocked-transport mode replaces
fetch in the child process; it does **not** verify network transport, proxy routing,
TLS, a real Jira deployment or production authentication. The default smoke command
retains a real HTTP fixture server for an unrestricted host run.

Local Git repository initialized on main. No commit, remote, tag, push, npm publish,
global installation, real Jira write, credential import or skill installation was
performed. The initial release is a local prepared version, not a published release.

Subsequent handoff: the user moved the repository to a local workspace
and reported adding it to Projects; the directory and working 0.1.0 CLI were verified.
That did not expand this thread's sandbox write access. See [iteration 1](iteration-1.md)
for the next prepared patch, current test evidence and remaining live-validation work.
