import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bumpExtensionVersion } from './extension-version.mjs';

const repositoryRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const version = await bumpExtensionVersion(process.argv.slice(2));
console.log(`Extension version: ${version}`);

const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
const result = spawnSync(pnpm, ['exec', 'turbo', 'run', 'build'], {
  cwd: repositoryRoot,
  shell: process.platform === 'win32',
  stdio: 'inherit',
});

if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
