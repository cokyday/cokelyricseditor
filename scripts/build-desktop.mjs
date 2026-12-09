import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import { build } from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function resolveSourceFfmpegBinary() {
  const exeName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const directCandidate = path.join(rootDir, 'node_modules', 'ffmpeg-static', exeName);
  if (fs.existsSync(directCandidate)) return directCandidate;

  try {
    const cmd = process.platform === 'win32' ? 'where ffmpeg' : 'which ffmpeg';
    const out = execSync(cmd, { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString('utf8')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find(Boolean);
    if (out && fs.existsSync(out)) return out;
  } catch {
    // system ffmpeg unavailable
  }
  return null;
}

async function run() {
  const outDir = path.join(rootDir, 'dist-electron');
  const binDir = path.join(outDir, 'bin');
  fs.mkdirSync(binDir, { recursive: true });

  await build({
    entryPoints: [path.join(rootDir, 'server.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    packages: 'external',
    outfile: path.join(outDir, 'server.mjs'),
    sourcemap: false,
    logLevel: 'info',
  });

  const electronDir = path.join(rootDir, 'electron');
  fs.mkdirSync(electronDir, { recursive: true });
  const pngTarget = path.join(electronDir, 'icon.png');
  const rootIconSrc = path.join(rootDir, 'favicon.ico');
  if (!fs.existsSync(pngTarget) && fs.existsSync(rootIconSrc)) {
    fs.copyFileSync(rootIconSrc, pngTarget);
  }

  const exeName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const ffmpegSrc = resolveSourceFfmpegBinary();
  if (ffmpegSrc) {
    const dest = path.join(binDir, exeName);
    fs.copyFileSync(ffmpegSrc, dest);
    try {
      if (process.platform !== 'win32') fs.chmodSync(dest, 0o755);
    } catch {
      // ignore chmod errors
    }
    console.log(`Bundled ffmpeg binary from ${ffmpegSrc} -> dist-electron/bin/${exeName}`);
  } else {
    console.warn('Warning: ffmpeg-static not found locally; desktop build will rely on system PATH ffmpeg if present.');
  }

  console.log('Desktop backend bundled cleanly to dist-electron/server.mjs');
}

run().catch((err) => {
  console.error('Desktop bundle failed:', err);
  process.exit(1);
});
