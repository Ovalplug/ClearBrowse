import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const versionFiles = [
  resolve(repositoryRoot, 'apps', 'extension', 'package.json'),
  resolve(repositoryRoot, 'apps', 'extension', 'manifest.json'),
  resolve(repositoryRoot, 'apps', 'extension', 'manifest.firefox.json'),
];

export function incrementExtensionVersion(version, increment) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) throw new Error(`Invalid extension version: ${version}`);

  let major = Number(match[1]);
  let minor = Number(match[2]);
  let patch = Number(match[3]);

  if (increment === 'major') {
    major += 1;
    minor = 0;
    patch = 0;
  } else if (increment === 'minor') {
    minor += 1;
    patch = 0;
  } else {
    patch += 1;
  }

  return `${major}.${minor}.${patch}`;
}

export function parseVersionIncrement(arguments_) {
  const flags = new Map([
    ['--patch', 'patch'],
    ['-patch', 'patch'],
    ['--minor', 'minor'],
    ['-minor', 'minor'],
    ['--major', 'major'],
    ['-major', 'major'],
    ['--release', 'major'],
    ['-release', 'major'],
  ]);
  const increments = arguments_
    .filter((argument) => argument !== '--')
    .map((argument) => {
      const increment = flags.get(argument);
      if (!increment) throw new Error(`Unknown build version flag: ${argument}`);
      return increment;
    });
  if (increments.length > 1) {
    throw new Error('Specify at most one extension version increment flag');
  }
  return increments[0] ?? 'patch';
}

export async function bumpExtensionVersion(arguments_ = []) {
  const increment = parseVersionIncrement(arguments_);
  const [packagePath] = versionFiles;
  const packageJson = JSON.parse(await readFile(packagePath, 'utf8'));
  const nextVersion = incrementExtensionVersion(packageJson.version, increment);

  for (const versionFile of versionFiles) {
    const contents = await readFile(versionFile, 'utf8');
    const updated = contents.replace(
      /("version"\s*:\s*")[^"]+(")/,
      (_match, prefix, suffix) => `${prefix}${nextVersion}${suffix}`,
    );
    if (updated === contents) throw new Error(`Version field not found in ${versionFile}`);
    await writeFile(versionFile, updated, 'utf8');
  }

  return nextVersion;
}
