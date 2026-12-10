import { cp, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const extensionDirectory = resolve(scriptDirectory, '..');
const target = process.argv[2] ?? 'chromium';

if (target !== 'chromium' && target !== 'firefox') {
  throw new Error(`Unsupported extension target: ${target}`);
}

const outputDirectory = resolve(extensionDirectory, 'dist', target);
const runtimeDirectory = resolve(extensionDirectory, 'dist', 'runtime', target);
const iconsDirectory = resolve(extensionDirectory, 'icons');
const manifestName = target === 'firefox' ? 'manifest.firefox.json' : 'manifest.json';
const packageJson = JSON.parse(await readFile(resolve(extensionDirectory, 'package.json'), 'utf8'));
const manifestPath = resolve(extensionDirectory, manifestName);

await build({
  entryPoints: {
    background: resolve(extensionDirectory, 'src', 'background.ts'),
    content: resolve(extensionDirectory, 'src', 'content.ts'),
    popup: resolve(extensionDirectory, 'src', 'popup.ts'),
  },
  bundle: true,
  format: 'esm',
  target: target === 'firefox' ? 'firefox128' : 'chrome120',
  outdir: runtimeDirectory,
  entryNames: '[name]',
});

await mkdir(resolve(outputDirectory, 'src'), { recursive: true });
await cp(runtimeDirectory, resolve(outputDirectory, 'src'), { recursive: true });
await cp(iconsDirectory, resolve(outputDirectory, 'icons'), { recursive: true });
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
manifest.version = packageJson.version;
await Promise.all([
  writeFile(
    resolve(outputDirectory, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  ),
  copyFile(resolve(extensionDirectory, 'popup.html'), resolve(outputDirectory, 'popup.html')),
]);
