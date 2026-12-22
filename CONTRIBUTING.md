# Contributing

Use TypeScript with strict checking, Bun for development and Node.js 22+ for the
distributed CLI. Keep runtime dependencies at zero unless a concrete requirement
justifies adding one. Do not use superpowers skills.

Behavior changes require regression tests and an Unreleased changelog entry.
Update README examples and the API research notes when the command contract changes.

```sh
bun install --frozen-lockfile
bun run typecheck
bun test
bun run build
npm run test:package
python3 scripts/release.py check
git diff --check
```

For packaging changes, start from a clean checkout with locked development
dependencies installed and no `dist/`. Run `npm pack` and verify the installed
tarball's `jira-cli --version`. In a second clean checkout, run
`npm publish --dry-run --offline --access public` to exercise the release hooks.

Prepare one product increment per completed batch:

```sh
python3 scripts/release.py prepare minor
```

Use patch for compatible fixes, minor for new capabilities (and incompatible
changes below 1.0 with migration notes), major for incompatible changes at 1.0+.
The product version is package.json; bun.lock records dependency resolution and
does not duplicate the product version. JSON schemaVersion is independent.
Do not republish versions or rewrite release history. A version preparation is
not authorization to commit, tag, push or publish.

## GitHub 和 npm 发布

GitHub 目标为 `cognelis/jira-cli`，npm 公共包名为 `@cognelis/jira-cli`。发布前确认 GitHub 仓库已建立、Actions 已启用，并用 `git remote get-url origin` 核对目标地址。

1. **第一次打标签前**，让仓库 Actions 变量 `NPM_TRUSTED_PUBLISHING` 保持未设置。在准备好的提交上推送与 `package.json` 一致的 `vX.Y.Z` 标签时，`.github/workflows/release.yml` 会校验版本、运行测试、验证安装包，并将同一个 `.tgz` 附到 GitHub Release。
2. **首次发布到 npm**，使用有权在 `@cognelis` 下创建公共包的账号，启用双重认证（2FA）。发布人在自己的终端登录，然后从对应的 GitHub Release 下载已验证的包。在空目录执行下列命令，将 `vX.Y.Z` 替换为实际标签；最后一行会正式发布，并可能要求浏览器确认。[npm 公共作用域包发布说明](https://docs.npmjs.com/creating-and-publishing-scoped-public-packages/)

   ```sh
   tag=vX.Y.Z
   file="cognelis-jira-cli-${tag#v}.tgz"
   gh release download "$tag" --repo cognelis/jira-cli --pattern "$file"
   npm login --registry=https://registry.npmjs.org
   npm whoami --registry=https://registry.npmjs.org
   npm publish "./$file" --access public --registry=https://registry.npmjs.org
   ```

3. **后续标签自动发布**，在准备下一个版本时，打开 npm 包的 **Settings → Trusted publishing → GitHub Actions**。组织填 `cognelis`，仓库填 `jira-cli`，Workflow filename 填 `release.yml`，Environment 留空，并允许直接执行 `npm publish`。随后在 GitHub 仓库的 **Settings → Secrets and variables → Actions → Variables** 中设置 `NPM_TRUSTED_PUBLISHING=true`。下一个版本标签将通过 OIDC 发布，无需配置 `NPM_TOKEN`。新增的信任配置需在两天内完成第一次成功发布，适合在下个标签就绪时添加。[npm 可信发布说明](https://docs.npmjs.com/trusted-publishers/)

Use conventional commit titles without scope. Use your configured Git identity. Credit actual AI participants only. Source changes in
the initial implementation are left uncommitted for review unless requested.

API tests must use a local fixture server or injected transport. Never mutate a
real Jira deployment as part of validation. Keep token values out of argv,
fixtures containing real credentials, response diagnostics and logs.

## Homebrew

npm 发布成功后，只读的 `homebrew` 任务会核对同一标签，并在 macOS 上试装和测试配方。[Homebrew 仓库](https://github.com/cognelis/homebrew-tools/actions/workflows/sync.yml)每 10 分钟检查一次 npm 并提交验证通过的升级。若只需重试 Homebrew 更新，可在该仓库的 `main` 分支运行 **Sync CLI releases**，无需重新打标签或发布 npm 包。
