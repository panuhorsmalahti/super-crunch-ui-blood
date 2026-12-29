// The Rust implementation, as it was right before the conversion to Blood. It
// is taken from this repository's history and built with its own tools, so the
// comparison is against exactly what was there.
import { execFile } from 'node:child_process';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ROOT = resolve(import.meta.dirname, '..');
export const RUST_COMMIT = '3d0b903b606f99eae7b953800cb432e1a7cb3d95';
export const RUST_NAME = 'super-crunch-ui (Rust)';
const DIR = join(ROOT, 'target', 'rust-baseline', RUST_COMMIT.slice(0, 12));

/** Check out the Rust sources once. Returns their directory. */
export async function rustSources() {
  const marker = join(DIR, '.extracted');
  if (await stat(marker).catch(() => null)) return DIR;
  await mkdir(DIR, { recursive: true });
  try {
    await run('sh', ['-c', `git -C "${ROOT}" archive ${RUST_COMMIT} | tar -x -C "${DIR}"`], { maxBuffer: 1 << 26 });
  } catch (error) {
    throw new Error(`The Rust version is commit ${RUST_COMMIT} of this repository, which this checkout lacks (a shallow clone?): ${error.stderr || error.message}`);
  }
  await writeFile(marker, '');
  return DIR;
}

/** Build one of the Rust examples into `out`, the way `npm run build` did. */
export async function buildRust(app, options) {
  const dir = await rustSources();
  const { build } = await import(pathToFileURL(join(dir, 'bin', 'build.mjs')).href);
  return build(join(dir, 'examples', app), options);
}
