import { chmod, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
const root = resolve(import.meta.dirname, '..');
await mkdir(resolve(root, 'dist'), { recursive: true });
const result = await Bun.build({ entrypoints: [resolve(root, 'src/cli.ts')], outdir: resolve(root, 'dist'), target: 'node', format: 'esm', sourcemap: 'external' });
if (!result.success) throw new Error(result.logs.join('\n'));
await chmod(resolve(root, 'bin/jira-cli.mjs'), 0o755);
// Keep npm pack --json stdout machine-readable when prepack runs this build.
console.error('Built jira-cli for Node.js.');
