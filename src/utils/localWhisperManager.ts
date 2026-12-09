import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { Readable } from 'stream';
import { finished } from 'stream/promises';

const execFileAsync = promisify(execFile);

export type WhisperModelPresetId =
  | 'tiny'
  | 'base'
  | 'small'
  | 'medium'
  | 'large-v3-turbo'
  | 'large-v3';

export interface WhisperModelCatalogItem {
  id: WhisperModelPresetId;
  fileName: string;
  approxSizeLabel: string;
  downloadUrl: string;
}

export const WHISPER_MODEL_CATALOG: Record<WhisperModelPresetId, WhisperModelCatalogItem> = {
  tiny: {
    id: 'tiny',
    fileName: 'ggml-tiny.bin',
    approxSizeLabel: '~75 MB',
    downloadUrl: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin',
  },
  base: {
    id: 'base',
    fileName: 'ggml-base.bin',
    approxSizeLabel: '~142 MB',
    downloadUrl: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin',
  },
  small: {
    id: 'small',
    fileName: 'ggml-small.bin',
    approxSizeLabel: '~466 MB',
    downloadUrl: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin',
  },
  medium: {
    id: 'medium',
    fileName: 'ggml-medium.bin',
    approxSizeLabel: '~1.5 GB',
    downloadUrl: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-medium.bin',
  },
  'large-v3-turbo': {
    id: 'large-v3-turbo',
    fileName: 'ggml-large-v3-turbo.bin',
    approxSizeLabel: '~1.5 GB',
    downloadUrl: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo.bin',
  },
  'large-v3': {
    id: 'large-v3',
    fileName: 'ggml-large-v3.bin',
    approxSizeLabel: '~2.9 GB',
    downloadUrl: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3.bin',
  },
};

export interface WhisperDownloadProgress {
  active: boolean;
  kind: 'engine' | 'model' | null;
  targetId?: string;
  stage: string;
  downloadedBytes: number;
  totalBytes: number;
  progressPct: number;
  error?: string;
}

let currentDownloadState: WhisperDownloadProgress = {
  active: false,
  kind: null,
  stage: '',
  downloadedBytes: 0,
  totalBytes: 0,
  progressPct: 0,
};

export function getWhisperDownloadProgress(): WhisperDownloadProgress {
  return { ...currentDownloadState };
}

export function resolveWhisperModelPresetId(rawModel: string | undefined): WhisperModelPresetId | null {
  const norm = String(rawModel || '')
    .trim()
    .toLowerCase()
    .replace(/^systran\/faster-whisper-/, '')
    .replace(/^openai\/whisper-/, '')
    .replace(/^ggml-/, '')
    .replace(/\.bin$/, '');
  if (norm in WHISPER_MODEL_CATALOG) {
    return norm as WhisperModelPresetId;
  }
  return null;
}

export function getWhisperWorkspaceDir(envFilePath: string): string {
  const baseDir = envFilePath ? path.dirname(envFilePath) : process.cwd();
  return path.join(baseDir, 'whisper');
}

function getEngineSearchDirs(whisperDir: string): string[] {
  const home = os.homedir();
  const localAppData = process.env.LOCALAPPDATA || '';
  const dirs = [
    path.join(whisperDir, 'bin'),
    whisperDir,
    path.join(whisperDir, 'bin', 'Release'),
    ...(process.platform === 'win32'
      ? [
          'C:\\whisper.cpp',
          'C:\\whisper.cpp\\build\\bin\\Release',
          'C:\\Program Files\\whisper.cpp',
          path.join(home, 'whisper.cpp'),
          path.join(home, 'Downloads', 'whisper-bin-x64'),
          ...(localAppData ? [path.join(localAppData, 'whisper.cpp')] : []),
        ]
      : [
          path.join(home, 'whisper.cpp'),
          path.join(home, 'whisper.cpp', 'build', 'bin'),
          '/usr/local/bin',
          '/usr/bin',
        ]),
  ];
  return Array.from(new Set(dirs.filter(Boolean)));
}

function findExecutableInDirs(dirs: string[], names: string[]): string | null {
  for (const dir of dirs) {
    for (const exe of names) {
      const candidate = path.join(dir, exe);
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {
        // ignore unreadable path
      }
    }
  }

  // Recursive shallow search (depth 1) inside whisper/bin in case zip extracted a subfolder
  for (const dir of dirs.slice(0, 2)) {
    try {
      if (!fs.existsSync(dir)) continue;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        for (const exe of names) {
          const nested = path.join(dir, entry.name, exe);
          if (fs.existsSync(nested) && fs.statSync(nested).isFile()) {
            return nested;
          }
        }
      }
    } catch {
      // ignore
    }
  }
  return null;
}

async function findExecutableOnPath(names: string[]): Promise<string | null> {
  const finder = process.platform === 'win32' ? 'where' : 'which';
  for (const name of names) {
    try {
      const { stdout } = await execFileAsync(finder, [name], { timeout: 1500 });
      const firstLine = stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .find(Boolean);
      if (firstLine && fs.existsSync(firstLine)) {
        return firstLine;
      }
    } catch {
      // not on PATH
    }
  }
  return null;
}

async function probeRunningLocalWhisperHttpServer(): Promise<string | null> {
  const candidates = [
    'http://127.0.0.1:8000/v1',
    'http://127.0.0.1:8080/v1',
    'http://127.0.0.1:8178/v1',
    'http://127.0.0.1:9000/v1',
  ];

  const probes = candidates.map(async (baseUrl) => {
    try {
      const res = await fetch(`${baseUrl}/models`, {
        method: 'GET',
        signal: AbortSignal.timeout(450),
      });
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (res.ok && ct.includes('application/json')) {
        const json: any = await res.json();
        if (
          Array.isArray(json?.data) &&
          json.data.some((m: any) => /whisper/i.test(String(m?.id || '')))
        ) {
          return baseUrl;
        }
      }
    } catch {
      // ignore
    }
    if (baseUrl.includes(':8178')) {
      try {
        const root = baseUrl.replace(/\/v1$/, '');
        const res = await fetch(`${root}/health`, {
          method: 'GET',
          signal: AbortSignal.timeout(450),
        });
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (res.ok && ct.includes('application/json')) {
          const json: any = await res.json();
          if (typeof json?.status === 'string') return baseUrl;
        }
      } catch {
        // ignore
      }
    }
    return null;
  });

  const results = await Promise.all(probes);
  return results.find(Boolean) || null;
}

export function getInstalledWhisperModels(
  whisperDir: string,
  extraEngineDir?: string | null
): Array<{ id: WhisperModelPresetId | string; fileName: string; filePath: string; sizeBytes: number }> {
  const modelDirs = Array.from(
    new Set(
      [
        path.join(whisperDir, 'models'),
        whisperDir,
        ...(extraEngineDir ? [path.join(extraEngineDir, 'models'), path.join(path.dirname(extraEngineDir), 'models')] : []),
      ].filter(Boolean)
    )
  );

  const found: Array<{ id: string; fileName: string; filePath: string; sizeBytes: number }> = [];
  const seenFiles = new Set<string>();

  for (const dir of modelDirs) {
    try {
      if (!fs.existsSync(dir)) continue;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isFile()) continue;
        if (!/^ggml-.*\.bin$/i.test(entry.name)) continue;
        if (seenFiles.has(entry.name.toLowerCase())) continue;
        const fullPath = path.join(dir, entry.name);
        const stat = fs.statSync(fullPath);
        if (stat.size < 1024 * 1024) continue; // ignore broken tiny partial files
        seenFiles.add(entry.name.toLowerCase());
        const presetId = resolveWhisperModelPresetId(entry.name) || entry.name.replace(/^ggml-|\.bin$/gi, '');
        found.push({
          id: presetId,
          fileName: entry.name,
          filePath: fullPath,
          sizeBytes: stat.size,
        });
      }
    } catch {
      // ignore unreadable directory
    }
  }

  return found;
}

export interface DetectedWhisperStatus {
  engineInstalled: boolean;
  enginePath: string | null;
  engineKind: 'cli' | 'http' | 'none';
  detectedHttpUrl: string | null;
  autoBaseUrl: string | null;
  installedModels: Array<{ id: string; fileName: string; filePath: string; sizeBytes: number }>;
  canDownloadEngineOnThisOs: boolean;
  download: WhisperDownloadProgress;
}

export async function detectLocalWhisperStatus(envFilePath: string): Promise<DetectedWhisperStatus> {
  const whisperDir = getWhisperWorkspaceDir(envFilePath);
  const exeNames =
    process.platform === 'win32'
      ? ['whisper-cli.exe', 'main.exe', 'whisper.exe']
      : ['whisper-cli', 'whisper'];

  const searchDirs = getEngineSearchDirs(whisperDir);
  let enginePath = findExecutableInDirs(searchDirs, exeNames);
  if (!enginePath) {
    enginePath = await findExecutableOnPath(exeNames);
  }

  const detectedHttpUrl = await probeRunningLocalWhisperHttpServer();
  const installedModels = getInstalledWhisperModels(
    whisperDir,
    enginePath ? path.dirname(enginePath) : null
  );

  const engineInstalled = Boolean(enginePath || detectedHttpUrl);
  const engineKind: 'cli' | 'http' | 'none' = enginePath
    ? 'cli'
    : detectedHttpUrl
      ? 'http'
      : 'none';
  const autoBaseUrl = detectedHttpUrl || (enginePath ? 'local://whisper-cli' : null);

  return {
    engineInstalled,
    enginePath,
    engineKind,
    detectedHttpUrl,
    autoBaseUrl,
    installedModels,
    canDownloadEngineOnThisOs: process.platform === 'win32',
    download: getWhisperDownloadProgress(),
  };
}

function isAllowedGithubReleaseUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return (
      h === 'github.com' ||
      h === 'api.github.com' ||
      h === 'objects.githubusercontent.com' ||
      h === 'release-assets.githubusercontent.com'
    );
  } catch {
    return false;
  }
}

function isAllowedHuggingFaceModelUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return (
      h === 'huggingface.co' ||
      h.endsWith('.huggingface.co') ||
      h.endsWith('.hf.co') ||
      h === 'cdn-lfs.huggingface.co' ||
      h === 'cdn-lfs-us-1.huggingface.co'
    );
  } catch {
    return false;
  }
}

async function downloadFileWithProgress(opts: {
  url: string;
  destPath: string;
  kind: 'engine' | 'model';
  targetId: string;
  stageLabel: string;
  validateRedirectHost: (u: string) => boolean;
}): Promise<void> {
  const dir = path.dirname(opts.destPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const partPath = `${opts.destPath}.part`;

  const res = await fetch(opts.url, {
    redirect: 'follow',
    headers: { 'User-Agent': 'cokelyrics-sync-studio' },
    signal: AbortSignal.timeout(15 * 60 * 1000),
  });

  if (!res.ok || !res.body) {
    throw new Error(`Download failed (${res.status} ${res.statusText})`);
  }
  if (res.url && !opts.validateRedirectHost(res.url)) {
    throw new Error('Unexpected download redirect host blocked for safety.');
  }

  const totalBytes = Number(res.headers.get('content-length') || 0);
  let downloadedBytes = 0;

  currentDownloadState = {
    active: true,
    kind: opts.kind,
    targetId: opts.targetId,
    stage: opts.stageLabel,
    downloadedBytes: 0,
    totalBytes,
    progressPct: 0,
  };

  const fileStream = fs.createWriteStream(partPath);
  const nodeReadable = Readable.fromWeb(res.body as any);

  nodeReadable.on('data', (chunk: Buffer) => {
    downloadedBytes += chunk.length;
    const pct = totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
    currentDownloadState = {
      ...currentDownloadState,
      downloadedBytes,
      totalBytes,
      progressPct: pct,
    };
  });

  try {
    nodeReadable.pipe(fileStream);
    await finished(fileStream);
    fs.renameSync(partPath, opts.destPath);
  } catch (err) {
    try {
      if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

export async function downloadWhisperEngine(
  envFilePath: string,
  onSuccessUpdateEnv: (autoUrl: string) => void
): Promise<void> {
  if (currentDownloadState.active) {
    throw new Error('Another Whisper download is already in progress.');
  }
  if (process.platform !== 'win32') {
    throw new Error(
      'One-click Whisper binary download is built for Windows 64-bit (.exe). On Linux/macOS, install whisper-cli via Homebrew/package manager or run a local Whisper server.'
    );
  }

  const whisperDir = getWhisperWorkspaceDir(envFilePath);
  const binDir = path.join(whisperDir, 'bin');
  const zipPath = path.join(whisperDir, 'whisper-bin-x64.zip');

  currentDownloadState = {
    active: true,
    kind: 'engine',
    targetId: 'whisper-bin-x64',
    stage: 'Checking latest Whisper release...',
    downloadedBytes: 0,
    totalBytes: 0,
    progressPct: 0,
  };

  try {
    const releaseRes = await fetch('https://api.github.com/repos/ggml-org/whisper.cpp/releases/latest', {
      headers: {
        'User-Agent': 'cokelyrics-sync-studio',
        Accept: 'application/vnd.github+json',
      },
      signal: AbortSignal.timeout(20000),
    });

    if (!releaseRes.ok) {
      throw new Error(`Could not query GitHub Releases (${releaseRes.status})`);
    }
    const releaseJson: any = await releaseRes.json();
    const assets: any[] = Array.isArray(releaseJson?.assets) ? releaseJson.assets : [];
    const winAsset =
      assets.find((a) => String(a?.name || '').toLowerCase() === 'whisper-bin-x64.zip') ||
      assets.find((a) => /whisper.*bin.*x64\.zip$/i.test(String(a?.name || '')));

    if (!winAsset?.browser_download_url || !isAllowedGithubReleaseUrl(winAsset.browser_download_url)) {
      throw new Error('Windows x64 Whisper binary package not found in latest release.');
    }

    await downloadFileWithProgress({
      url: winAsset.browser_download_url,
      destPath: zipPath,
      kind: 'engine',
      targetId: 'whisper-bin-x64',
      stageLabel: 'Downloading Offline Whisper engine...',
      validateRedirectHost: isAllowedGithubReleaseUrl,
    });

    currentDownloadState = {
      ...currentDownloadState,
      stage: 'Extracting Whisper files...',
      progressPct: 99,
    };

    if (!fs.existsSync(binDir)) {
      fs.mkdirSync(binDir, { recursive: true });
    }

    // Extract safely using Windows built-in PowerShell Expand-Archive
    await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${binDir.replace(/'/g, "''")}' -Force`,
      ],
      { timeout: 60000 }
    );

    try {
      if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
    } catch {
      // ignore cleanup
    }

    const detected = await detectLocalWhisperStatus(envFilePath);
    if (!detected.enginePath) {
      throw new Error('Whisper zip extracted, but whisper-cli.exe was not found.');
    }

    onSuccessUpdateEnv('local://whisper-cli');
    currentDownloadState = {
      active: false,
      kind: null,
      stage: 'Offline Whisper installed and ready.',
      downloadedBytes: currentDownloadState.downloadedBytes,
      totalBytes: currentDownloadState.totalBytes,
      progressPct: 100,
    };
  } catch (err: any) {
    currentDownloadState = {
      active: false,
      kind: null,
      stage: 'Download failed',
      downloadedBytes: 0,
      totalBytes: 0,
      progressPct: 0,
      error: err?.message || 'Failed to download Whisper engine.',
    };
    throw err;
  }
}

export async function downloadWhisperModel(
  envFilePath: string,
  rawModelInput: string,
  onSuccessUpdateEnv: (modelId: string, autoBaseUrl?: string | null) => void
): Promise<WhisperModelCatalogItem> {
  if (currentDownloadState.active) {
    throw new Error('Another Whisper download is already in progress.');
  }

  const presetId = resolveWhisperModelPresetId(rawModelInput);
  if (!presetId) {
    throw new Error('Only built-in preset models (tiny, base, small, medium, large-v3-turbo, large-v3) can be auto-downloaded.');
  }

  const spec = WHISPER_MODEL_CATALOG[presetId];
  const whisperDir = getWhisperWorkspaceDir(envFilePath);
  const modelsDir = path.join(whisperDir, 'models');
  const destPath = path.join(modelsDir, spec.fileName);

  try {
    await downloadFileWithProgress({
      url: spec.downloadUrl,
      destPath,
      kind: 'model',
      targetId: spec.id,
      stageLabel: `Downloading Whisper ${spec.id} (${spec.approxSizeLabel})...`,
      validateRedirectHost: isAllowedHuggingFaceModelUrl,
    });

    const detected = await detectLocalWhisperStatus(envFilePath);
    onSuccessUpdateEnv(`Systran/faster-whisper-${spec.id}`, detected.autoBaseUrl);

    currentDownloadState = {
      active: false,
      kind: null,
      targetId: spec.id,
      stage: `Whisper ${spec.id} model ready.`,
      downloadedBytes: currentDownloadState.downloadedBytes,
      totalBytes: currentDownloadState.totalBytes,
      progressPct: 100,
    };
    return spec;
  } catch (err: any) {
    currentDownloadState = {
      active: false,
      kind: null,
      targetId: spec.id,
      stage: 'Model download failed',
      downloadedBytes: 0,
      totalBytes: 0,
      progressPct: 0,
      error: err?.message || 'Failed to download Whisper model.',
    };
    throw err;
  }
}

function parseWhisperClockToSeconds(clock: string | undefined): number {
  const clean = String(clock || '').trim().replace(',', '.');
  const m = clean.match(/^(\d+):(\d+):(\d+(?:\.\d+)?)$/);
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

export async function transcribeWithLocalWhisperCli(params: {
  envFilePath: string;
  ffmpegPath: string;
  audioBase64: string;
  mimeType: string;
  requestedModel: string;
  promptHint?: string;
}): Promise<{
  text: string;
  duration?: number;
  segments: Array<{ start: number; end: number; text: string }>;
  words: Array<{ word: string; start: number; end: number }>;
}> {
  const status = await detectLocalWhisperStatus(params.envFilePath);
  if (!status.enginePath) {
    throw new Error(
      'Offline Whisper engine is not installed yet. Click "Download Whisper" in API Key settings first.'
    );
  }

  const presetId = resolveWhisperModelPresetId(params.requestedModel);
  let chosenModel =
    (presetId && status.installedModels.find((m) => m.id === presetId)) ||
    status.installedModels[0];

  if (!chosenModel) {
    throw new Error(
      'No Offline Whisper model downloaded yet. Select a model preset and click "Download Model" in API Key settings.'
    );
  }

  const tmpDir = os.tmpdir();
  const uid = crypto.randomBytes(6).toString('hex');
  const cleanB64 = params.audioBase64.replace(/^data:[^;]+;base64,/, '');
  const ext = params.mimeType.includes('wav')
    ? 'wav'
    : params.mimeType.includes('m4a') || params.mimeType.includes('mp4')
      ? 'm4a'
      : params.mimeType.includes('ogg')
        ? 'ogg'
        : params.mimeType.includes('webm')
          ? 'webm'
          : 'mp3';

  const inputFile = path.join(tmpDir, `cw_in_${uid}.${ext}`);
  const wavFile = path.join(tmpDir, `cw_wav_${uid}.wav`);
  const outPrefix = path.join(tmpDir, `cw_out_${uid}`);
  const outJsonFile = `${outPrefix}.json`;

  try {
    fs.writeFileSync(inputFile, Buffer.from(cleanB64, 'base64'));

    await execFileAsync(
      params.ffmpegPath,
      ['-y', '-i', inputFile, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wavFile],
      { timeout: 60000 }
    );

    const cpuCount = Math.max(2, Math.min(8, os.cpus().length || 4));
    const cliArgs = [
      '-m',
      chosenModel.filePath,
      '-f',
      wavFile,
      '-l',
      'auto',
      '-t',
      String(cpuCount),
      '-oj',
      '-of',
      outPrefix,
    ];
    if (params.promptHint && params.promptHint.trim()) {
      cliArgs.push('--prompt', params.promptHint.trim().slice(0, 220));
    }

    await execFileAsync(status.enginePath, cliArgs, {
      timeout: 5 * 60 * 1000,
      maxBuffer: 16 * 1024 * 1024,
    });

    if (!fs.existsSync(outJsonFile)) {
      throw new Error('Offline Whisper finished without producing transcription output.');
    }

    const parsed = JSON.parse(fs.readFileSync(outJsonFile, 'utf8'));
    const rawItems: any[] = Array.isArray(parsed?.transcription) ? parsed.transcription : [];

    const segments: Array<{ start: number; end: number; text: string }> = [];
    const words: Array<{ word: string; start: number; end: number }> = [];

    for (const item of rawItems) {
      const txt = String(item?.text || '').trim();
      if (!txt) continue;

      const startSec =
        typeof item?.offsets?.from === 'number'
          ? item.offsets.from / 1000
          : parseWhisperClockToSeconds(item?.timestamps?.from);
      const rawEndSec =
        typeof item?.offsets?.to === 'number'
          ? item.offsets.to / 1000
          : parseWhisperClockToSeconds(item?.timestamps?.to);
      const endSec = Math.max(startSec + 0.15, rawEndSec);

      segments.push({
        start: Number(startSec.toFixed(2)),
        end: Number(endSec.toFixed(2)),
        text: txt,
      });

      const pieces = txt.split(/\s+/).filter(Boolean);
      const span = Math.max(0.12, endSec - startSec);
      const totalChars = pieces.reduce((acc, w) => acc + Math.max(1, w.length), 0);
      let cursor = startSec;
      pieces.forEach((piece, idx) => {
        const frac = Math.max(1, piece.length) / Math.max(1, totalChars);
        const wDur = idx === pieces.length - 1 ? Math.max(0.04, endSec - cursor) : Math.max(0.04, span * frac);
        const wEnd = idx === pieces.length - 1 ? endSec : Math.min(endSec, cursor + wDur);
        words.push({
          word: piece,
          start: Number(cursor.toFixed(2)),
          end: Number(Math.max(cursor + 0.04, wEnd).toFixed(2)),
        });
        cursor = wEnd;
      });
    }

    return {
      text: segments.map((s) => s.text).join(' '),
      duration: segments.length > 0 ? segments[segments.length - 1].end : undefined,
      segments,
      words,
    };
  } finally {
    for (const f of [inputFile, wavFile, outJsonFile]) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {
        // ignore cleanup
      }
    }
  }
}
