#!/usr/bin/env python3
"""Local version/changelog preparation. Never commits, tags, pushes or publishes."""
import datetime
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent

def main():
    package_path = ROOT / 'package.json'
    package = json.loads(package_path.read_text())
    if package.get('license') != 'MIT':
        raise ValueError('package.json must declare MIT')
    version = package['version']
    if not re.fullmatch(r'\d+\.\d+\.\d+', version):
        raise ValueError('Expected a plain MAJOR.MINOR.PATCH version')
    skill_path = ROOT / 'skills/jira-cli/SKILL.md'
    skill = skill_path.read_text()
    header, separator, body = skill.partition('\n---\n')
    if not separator or not header.startswith('---\n') or re.findall(r'^  cli-version: (.*)$', header, re.M) != [version]:
        raise ValueError('Bundled Skill version must match package.json')
    if 'license: MIT' not in header.splitlines():
        raise ValueError('Bundled Skill must declare MIT')
    plugins = {}
    for path in (ROOT / 'skills/.codex-plugin/plugin.json', ROOT / 'skills/.claude-plugin/plugin.json'):
        manifest = json.loads(path.read_text())
        if manifest.get('license') != 'MIT':
            raise ValueError(f'Plugin must declare MIT: {path}')
        if manifest.get('version') != version:
            raise ValueError(f'Plugin version must match package.json: {path}')
        plugins[path] = manifest
    changelog_path = ROOT / 'CHANGELOG.md'
    changelog = changelog_path.read_text()
    if sys.argv[1:] == ['check']:
        if version != '0.0.0' and f'## [{version}] - ' not in changelog:
            raise ValueError('Missing release notes')
        if '## [Unreleased]' not in changelog:
            raise ValueError('Missing Unreleased section')
        if not (ROOT / 'bun.lock').exists():
            raise ValueError('Missing dependency lockfile')
        print(f'Release metadata OK: {version}')
        return
    if len(sys.argv) != 3 or sys.argv[1] != 'prepare' or sys.argv[2] not in ('patch', 'minor', 'major'):
        raise ValueError('Usage: release.py check | prepare patch|minor|major')
    match = re.search(r'## \[Unreleased\]\n(.*?)(?=\n## \[|\Z)', changelog, re.S)
    if not match or not match.group(1).strip():
        raise ValueError('Unreleased is empty')
    parts = [int(p) for p in version.split('.')]
    index = {'major': 0, 'minor': 1, 'patch': 2}[sys.argv[2]]
    parts[index] += 1
    parts[index + 1:] = [0] * (2 - index)
    next_version = '.'.join(map(str, parts))
    if f'## [{next_version}]' in changelog:
        raise ValueError('Duplicate release')
    updated_header = re.sub(r'^  cli-version: .*$', f'  cli-version: {next_version}', header, flags=re.M)
    skill_path.write_text(updated_header + separator + body)
    for path, manifest in plugins.items():
        manifest['version'] = next_version
        path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n')
    package['version'] = next_version
    notes = f'## [Unreleased]\n\n## [{next_version}] - {datetime.date.today().isoformat()}\n{match.group(1)}'
    changelog_path.write_text(changelog[:match.start()] + notes + changelog[match.end():])
    package_path.write_text(json.dumps(package, indent=2, ensure_ascii=False) + '\n')
    print(f'Prepared {next_version}; no commit or publication performed.')

if __name__ == '__main__':
    try:
        main()
    except (ValueError, OSError) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
