import { cp, copyFile, mkdir } from 'node:fs/promises';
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
const manifestName = target === 'firefox' ? 'manifest.firefox.json' : 'manifest.json';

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
await Promise.all([
  copyFile(resolve(extensionDirectory, manifestName), resolve(outputDirectory, 'manifest.json')),
  copyFile(resolve(extensionDirectory, 'popup.html'), resolve(outputDirectory, 'popup.html')),
]);
