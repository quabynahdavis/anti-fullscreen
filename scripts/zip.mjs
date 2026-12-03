import { readFile, mkdir, rm, stat } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
const releaseDir = join(ROOT, 'release');

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

await mkdir(releaseDir, { recursive: true });

for (const browser of ['chrome', 'firefox']) {
  const source = join(ROOT, 'dist', browser);
  if (!(await exists(join(source, 'manifest.json')))) {
    throw new Error(`dist/${browser} is missing; run pnpm build first`);
  }

  const archive = join(releaseDir, `fullscreen-spoofer-${browser}-${pkg.version}.zip`);
  await rm(archive, { force: true });

  const result = spawnSync('zip', ['-r', '-X', '-q', archive, '.'], {
    cwd: source,
    stdio: 'inherit',
  });

  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`zip exited with status ${result.status} for ${browser}`);
  }
  console.log(`  packaged release/${archive.slice(releaseDir.length + 1)}`);
}
