# Repository workflow

- Follow CONTRIBUTING.md. Do not use superpowers skills.
- This is a read-only Jira CLI. Implemented POST requests are JQL searches only.
- Never reuse Confluence or another server's credentials implicitly.
- Keep Data Center v2 and Cloud v3 endpoint and pagination contracts distinct.
- Preserve raw JSON/ADF. Disclose lossy Markdown and truncated embedded collections.
- Add behavior regressions for auth, pagination or protocol changes, then run
  typecheck, tests, build, npm tarball installation smoke, release check and diff check.
- Add user-visible changes under CHANGELOG.md Unreleased and prepare one appropriate
  product increment before delivery unless the user asks for an unreleased draft.
- Do not commit, tag, push, publish, modify real Jira issues or install global
  credentials without authorization. New local git initialization is permitted.

## Bilingual README

Keep the English `README.md` and Simplified Chinese `README.zh-CN.md` linked to each other. Update both when installation, commands, or examples change.
