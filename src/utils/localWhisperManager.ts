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

export interface DetectedGpuInfo {
  name: string;
  vendor: 'nvidia' | 'amd' | 'intel' | 'apple' | 'other';
  vramMb: number;
  cudaAvailable: boolean;
  cudaVersion?: string;
  isDiscrete: boolean;
}

export interface PcHardwareProfile {
  platform: string;
  arch: string;
  cpuModel: string;
  cpuCores: number;
  totalRamGb: number;
  gpus: DetectedGpuInfo[];
  bestGpu: DetectedGpuInfo | null;
  recommendedAccelerator: 'cuda' | 'vulkan' | 'blas' | 'cpu';
  recommendedModelId: WhisperModelPresetId;
  recommendedModelValue: string;
  recommendationReason: string;
}

let cachedHardwareProfile: { ts: number; data: PcHardwareProfile } | null = null;
const HARDWARE_CACHE_TTL_MS = 5 * 60 * 1000;

function classifyGpuVendor(name: string): {
  vendor: DetectedGpuInfo['vendor'];
  isDiscrete: boolean;
} {
  const lower = name.toLowerCase();
  if (/nvidia|geforce|rtx|gtx|quadro|tesla|titan/.test(lower)) {
    return { vendor: 'nvidia', isDiscrete: !/tegra/.test(lower) };
  }
  if (/amd|radeon/.test(lower)) {
    const isIgpu = /radeon\s*\(?tm\)?\s*graphics|vega\s*\d*\s*graphics|780m|680m|660m/i.test(lower);
    return { vendor: 'amd', isDiscrete: !isIgpu || /\brx\b|\bpro\b|\bxt\b/.test(lower) };
  }
  if (/intel/.test(lower)) {
    const isArc = /\barc\b/.test(lower);
    return { vendor: 'intel', isDiscrete: isArc };
  }
  if (/apple/.test(lower)) {
    return { vendor: 'apple', isDiscrete: false };
  }
  return { vendor: 'other', isDiscrete: false };
}

function scoreGpu(g: DetectedGpuInfo): number {
  let score = 0;
  if (g.cudaAvailable) score += 2000;
  if (g.vendor === 'nvidia') score += 1000;
  else if (g.vendor === 'amd' && g.isDiscrete) score += 700;
  else if (g.vendor === 'intel' && g.isDiscrete) score += 550;
  else if (g.vendor === 'apple') score += 600;
  else if (g.isDiscrete) score += 400;
  else score += 100;
  score += Math.min(24000, Math.max(0, g.vramMb)) / 24;
  return score;
}

export async function detectPcHardwareProfile(): Promise<PcHardwareProfile> {
  if (cachedHardwareProfile && Date.now() - cachedHardwareProfile.ts <= HARDWARE_CACHE_TTL_MS) {
    return cachedHardwareProfile.data;
  }

  const cpus = os.cpus() || [];
  const cpuModel = (cpus[0]?.model || 'CPU').trim();
  const cpuCores = Math.max(1, cpus.length || 2);
  const totalRamGb = Number((os.totalmem() / (1024 ** 3)).toFixed(1));
  const gpuMap = new Map<string, DetectedGpuInfo>();

  // 1. Probe NVIDIA driver & CUDA runtime directly via nvidia-smi (fast, accurate VRAM even > 4 GB)
  let cudaVersionGlobal: string | undefined;
  try {
    const [smiFull, smiCsv] = await Promise.all([
      execFileAsync('nvidia-smi', [], { timeout: 2000 }).catch(() => null),
      execFileAsync(
        'nvidia-smi',
        ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'],
        { timeout: 2000 }
      ).catch(() => null),
    ]);
    if (smiFull?.stdout) {
      const m = smiFull.stdout.match(/CUDA Version:\s*([\d.]+)/i);
      if (m && m[1]) cudaVersionGlobal = m[1];
    }
    if (smiCsv?.stdout) {
      for (const rawLine of smiCsv.stdout.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        const parts = line.split(',');
        const name = (parts[0] || '').trim();
        const vramMb = Math.round(Number((parts[1] || '0').trim()) || 0);
        if (!name || /failed|error/i.test(name)) continue;
        gpuMap.set(name.toLowerCase(), {
          name,
          vendor: 'nvidia',
          vramMb,
          cudaAvailable: true,
          cudaVersion: cudaVersionGlobal,
          isDiscrete: true,
        });
      }
    }
  } catch {
    // nvidia-smi unavailable
  }

  // 2. Query Windows display adapters (covers NVIDIA without smi, AMD Radeon, Intel Arc/UHD)
  if (process.platform === 'win32') {
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM | ConvertTo-Json -Compress',
        ],
        { timeout: 3000 }
      );
      const rawJson = (stdout || '').trim();
      if (rawJson) {
        const parsed = JSON.parse(rawJson);
        const list = Array.isArray(parsed) ? parsed : [parsed];
        for (const item of list) {
          const name = String(item?.Name || '').trim();
          if (!name || /microsoft basic|remote desktop|virtual/i.test(name)) continue;
          const key = name.toLowerCase();
          if (gpuMap.has(key)) continue;
          // Also avoid duplicating nvidia-smi entry under slightly different prefix
          const alreadyNvidia = Array.from(gpuMap.values()).some(
            (existing) => existing.vendor === 'nvidia' && (key.includes(existing.name.toLowerCase()) || existing.name.toLowerCase().includes(key))
          );
          if (alreadyNvidia) continue;
          const cls = classifyGpuVendor(name);
          const adapterRamMb = Math.round((Number(item?.AdapterRAM) || 0) / (1024 * 1024));
          gpuMap.set(key, {
            name,
            vendor: cls.vendor,
            vramMb: adapterRamMb,
            cudaAvailable: false,
            isDiscrete: cls.isDiscrete,
          });
        }
      }
    } catch {
      // ignore WMI/CIM failure
    }
  } else if (process.platform === 'darwin' && process.arch === 'arm64') {
    gpuMap.set('apple-silicon', {
      name: 'Apple Silicon Unified GPU (Metal)',
      vendor: 'apple',
      vramMb: Math.round(totalRamGb * 1024),
      cudaAvailable: false,
      isDiscrete: false,
    });
  }

  const gpus = Array.from(gpuMap.values()).sort((a, b) => scoreGpu(b) - scoreGpu(a));
  const bestGpu = gpus[0] || null;

  let recommendedAccelerator: PcHardwareProfile['recommendedAccelerator'] = 'cpu';
  if (bestGpu?.cudaAvailable) {
    recommendedAccelerator = 'cuda';
  } else if (bestGpu && bestGpu.isDiscrete) {
    recommendedAccelerator = 'vulkan';
  } else if (bestGpu?.vendor === 'apple') {
    recommendedAccelerator = 'cpu';
  }

  const hasFastGpu = Boolean(
    bestGpu && ((bestGpu.cudaAvailable && bestGpu.vramMb >= 3500) || (bestGpu.isDiscrete && bestGpu.vramMb >= 3500))
  );

  let recommendedModelId: WhisperModelPresetId = 'small';
  let recommendationReason = '';
  if (hasFastGpu && totalRamGb >= 7.5) {
    recommendedModelId = 'large-v3-turbo';
    recommendationReason = `Recommended for JP + EN songs (uses ${bestGpu!.name}${bestGpu!.vramMb > 0 ? `, ${(bestGpu!.vramMb / 1024).toFixed(0)} GB VRAM` : ''})`;
  } else if (totalRamGb >= 12 && cpuCores >= 6) {
    recommendedModelId = 'large-v3-turbo';
    recommendationReason = `Recommended for JP + EN songs (${totalRamGb} GB RAM, ${cpuCores} threads)`;
  } else if (totalRamGb >= 7.5) {
    recommendedModelId = 'small';
    recommendationReason = `Balanced speed & accuracy for ${totalRamGb} GB RAM (pair with Reference Lyrics for best sync)`;
  } else {
    recommendedModelId = 'base';
    recommendationReason = `Lightweight preset for ${totalRamGb} GB RAM — fast & stable`;
  }

  const profile: PcHardwareProfile = {
    platform: process.platform,
    arch: process.arch,
    cpuModel,
    cpuCores,
    totalRamGb,
    gpus,
    bestGpu,
    recommendedAccelerator,
    recommendedModelId,
    recommendedModelValue: `Systran/faster-whisper-${recommendedModelId}`,
    recommendationReason,
  };

  cachedHardwareProfile = { ts: Date.now(), data: profile };
  return profile;
}

export function getWhisperWorkspaceDir(envFilePath: string): string {
  const baseDir = envFilePath ? path.dirname(envFilePath) : process.cwd();
  return path.join(baseDir, 'whisper');
}

function getEngineSearchDirs(whisperDir: string): string[] {
  const home = os.homedir();
  const localAppData = process.env.LOCALAPPDATA || '';
  const dirs = [
    path.join(whisperDir, 'bin-gpu'),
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

export type WhisperEngineBackend = 'cuda' | 'vulkan' | 'blas' | 'cpu' | 'http' | 'none';

export interface DetectedWhisperStatus {
  engineInstalled: boolean;
  enginePath: string | null;
  cpuFallbackEnginePath: string | null;
  engineKind: 'cli' | 'http' | 'none';
  engineBackend: WhisperEngineBackend;
  detectedHttpUrl: string | null;
  autoBaseUrl: string | null;
  installedModels: Array<{ id: string; fileName: string; filePath: string; sizeBytes: number }>;
  canDownloadEngineOnThisOs: boolean;
  hardware: PcHardwareProfile;
  download: WhisperDownloadProgress;
}

function detectEngineBackendFromBinaryDir(exePath: string): WhisperEngineBackend {
  try {
    const dir = path.dirname(exePath);
    const entries = fs.readdirSync(dir).map((f) => f.toLowerCase());
    if (entries.some((f) => /cublas|ggml-cuda|cudart/.test(f))) return 'cuda';
    if (entries.some((f) => /ggml-vulkan|vulkan/.test(f))) return 'vulkan';
    if (entries.some((f) => /openblas|ggml-blas|blas/.test(f))) return 'blas';
  } catch {
    // ignore unreadable directory
  }
  return 'cpu';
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

  const cpuOnlyDirs = searchDirs.filter((d) => !d.endsWith(`${path.sep}bin-gpu`) && !d.endsWith('/bin-gpu'));
  const cpuFallbackEnginePath = findExecutableInDirs(cpuOnlyDirs, exeNames);

  const [detectedHttpUrl, hardware] = await Promise.all([
    probeRunningLocalWhisperHttpServer(),
    detectPcHardwareProfile(),
  ]);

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
  const engineBackend: WhisperEngineBackend = enginePath
    ? detectEngineBackendFromBinaryDir(enginePath)
    : detectedHttpUrl
      ? 'http'
      : 'none';
  const autoBaseUrl = detectedHttpUrl || (enginePath ? 'local://whisper-cli' : null);

  return {
    engineInstalled,
    enginePath,
    cpuFallbackEnginePath:
      cpuFallbackEnginePath && cpuFallbackEnginePath !== enginePath ? cpuFallbackEnginePath : null,
    engineKind,
    engineBackend,
    detectedHttpUrl,
    autoBaseUrl,
    installedModels,
    canDownloadEngineOnThisOs: process.platform === 'win32',
    hardware,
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
  const binGpuDir = path.join(whisperDir, 'bin-gpu');
  const cpuZipPath = path.join(whisperDir, 'whisper-bin-x64.zip');
  const gpuZipPath = path.join(whisperDir, 'whisper-gpu-x64.zip');

  currentDownloadState = {
    active: true,
    kind: 'engine',
    targetId: 'whisper-bin-x64',
    stage: 'Detecting PC GPU & checking latest Whisper release...',
    downloadedBytes: 0,
    totalBytes: 0,
    progressPct: 0,
  };

  try {
    const [hardware, releaseRes] = await Promise.all([
      detectPcHardwareProfile(),
      fetch('https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=20', {
        headers: {
          'User-Agent': 'cokelyrics-sync-studio',
          Accept: 'application/vnd.github+json',
        },
        signal: AbortSignal.timeout(20000),
      }),
    ]);

    if (!releaseRes.ok) {
      throw new Error(`Could not query GitHub Releases (${releaseRes.status})`);
    }
    const releasesPayload: any = await releaseRes.json();
    const releasesList: any[] = Array.isArray(releasesPayload)
      ? releasesPayload
      : releasePayloadValidObj(releasesPayload);

    function releasePayloadValidObj(obj: any): any[] {
      return obj && typeof obj === 'object' ? [obj] : [];
    }

    const pickCpuAssetFromAssets = (assets: any[]) =>
      assets.find((a) => String(a?.name || '').toLowerCase() === 'whisper-bin-x64.zip') ||
      assets.find((a) => /^whisper-bin-win-x64\.zip$/i.test(String(a?.name || ''))) ||
      assets.find(
        (a) =>
          /whisper.*bin.*x64\.zip$/i.test(String(a?.name || '')) &&
          !/cublas|cuda|blas|vulkan|opencl|arm64/i.test(String(a?.name || ''))
      );

    let chosenRelease: any = null;
    let cpuAsset: any = null;
    for (const rel of releasesList) {
      if (rel?.draft) continue;
      const relAssets: any[] = Array.isArray(rel?.assets) ? rel.assets : [];
      const found = pickCpuAssetFromAssets(relAssets);
      if (found?.browser_download_url && isAllowedGithubReleaseUrl(found.browser_download_url)) {
        chosenRelease = rel;
        cpuAsset = found;
        break;
      }
    }

    if (!cpuAsset?.browser_download_url) {
      throw new Error('Windows x64 Whisper binary package not found in recent GitHub releases.');
    }

    const assets: any[] = Array.isArray(chosenRelease?.assets) ? chosenRelease.assets : [];

    // 2. Pick optional matching GPU asset if user has NVIDIA CUDA or Vulkan GPU
    let gpuAsset: any = null;
    if (hardware.recommendedAccelerator === 'cuda' && hardware.bestGpu) {
      const majorVer = (hardware.bestGpu.cudaVersion || '').split('.')[0];
      if (majorVer === '11' || majorVer === '12') {
        gpuAsset = assets.find((a) =>
          new RegExp(`(?:cuda|cublas)-${majorVer}.*x64\\.zip$`, 'i').test(String(a?.name || '')) &&
          !/arm64|win32/i.test(String(a?.name || ''))
        );
      }
      if (!gpuAsset) {
        gpuAsset =
          assets.find(
            (a) =>
              /(?:cuda|cublas)-12.*x64\.zip$/i.test(String(a?.name || '')) &&
              !/arm64|win32/i.test(String(a?.name || ''))
          ) ||
          assets.find(
            (a) =>
              /(?:cuda|cublas).*x64\.zip$/i.test(String(a?.name || '')) &&
              !/arm64|win32/i.test(String(a?.name || ''))
          );
      }
    } else if (hardware.recommendedAccelerator === 'vulkan') {
      gpuAsset = assets.find(
        (a) =>
          /vulkan.*(?:win.*)?x64\.zip$/i.test(String(a?.name || '')) &&
          !/arm64|win32/i.test(String(a?.name || ''))
      );
    }

    // Install universal CPU build (serves as standalone & safe fallback)
    await downloadFileWithProgress({
      url: cpuAsset.browser_download_url,
      destPath: cpuZipPath,
      kind: 'engine',
      targetId: 'whisper-bin-x64',
      stageLabel: 'Downloading Offline Whisper engine (CPU base)...',
      validateRedirectHost: isAllowedGithubReleaseUrl,
    });

    currentDownloadState = {
      ...currentDownloadState,
      stage: 'Extracting Whisper CPU files...',
      progressPct: 99,
    };

    if (!fs.existsSync(binDir)) {
      fs.mkdirSync(binDir, { recursive: true });
    }

    await execFileAsync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Expand-Archive -LiteralPath '${cpuZipPath.replace(/'/g, "''")}' -DestinationPath '${binDir.replace(/'/g, "''")}' -Force`,
      ],
      { timeout: 60000 }
    );
    try {
      if (fs.existsSync(cpuZipPath)) fs.unlinkSync(cpuZipPath);
    } catch {
      // ignore cleanup
    }

    // Best-effort install matching GPU build into bin-gpu/ without risking the CPU engine
    if (gpuAsset?.browser_download_url && isAllowedGithubReleaseUrl(gpuAsset.browser_download_url)) {
      try {
        await downloadFileWithProgress({
          url: gpuAsset.browser_download_url,
          destPath: gpuZipPath,
          kind: 'engine',
          targetId: String(gpuAsset.name || 'whisper-gpu'),
          stageLabel: `Downloading GPU acceleration (${hardware.bestGpu?.name || hardware.recommendedAccelerator.toUpperCase()})...`,
          validateRedirectHost: isAllowedGithubReleaseUrl,
        });

        currentDownloadState = {
          ...currentDownloadState,
          stage: 'Extracting GPU acceleration files...',
          progressPct: 99,
        };

        if (!fs.existsSync(binGpuDir)) {
          fs.mkdirSync(binGpuDir, { recursive: true });
        }

        await execFileAsync(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `Expand-Archive -LiteralPath '${gpuZipPath.replace(/'/g, "''")}' -DestinationPath '${binGpuDir.replace(/'/g, "''")}' -Force`,
          ],
          { timeout: 60000 }
        );
      } catch (gpuErr: any) {
        console.warn('GPU Whisper add-on skipped cleanly (CPU fallback active):', gpuErr?.message || gpuErr);
      } finally {
        try {
          if (fs.existsSync(gpuZipPath)) fs.unlinkSync(gpuZipPath);
        } catch {
          // ignore cleanup
        }
      }
    }

    const detected = await detectLocalWhisperStatus(envFilePath);
    if (!detected.enginePath) {
      throw new Error('Whisper zip extracted, but whisper-cli.exe was not found.');
    }

    onSuccessUpdateEnv('local://whisper-cli');
    currentDownloadState = {
      active: false,
      kind: null,
      stage:
        detected.engineBackend === 'cuda' || detected.engineBackend === 'vulkan'
          ? `Offline Whisper installed (${detected.engineBackend.toUpperCase()} GPU + CPU fallback ready).`
          : 'Offline Whisper installed and ready.',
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

export interface LocalWhisperVerboseOutput {
  text: string;
  duration?: number;
  segments: Array<{ start: number; end: number; text: string }>;
  words: Array<{ word: string; start: number; end: number }>;
}

const WHISPER_RESULT_CACHE_TTL_MS = 10 * 60 * 1000;
const whisperCliCache = new Map<string, { ts: number; data: LocalWhisperVerboseOutput }>();
const inFlightWhisperJobs = new Map<string, Promise<LocalWhisperVerboseOutput>>();

function isWhisperHallucinationOrMusicTag(rawText: string, promptHint?: string): boolean {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return true;
  if (/^[\s♪♫★☆()\[\]{}<>「」『』【】.,!?…—–\-~〜、。\u3000]+$/.test(trimmed)) return true;
  if (/^[\[(](?:blank_audio|music|silence|applause|laughter|singing|noise|音楽|拍手|歓声|無音|笑い)[\])]$/i.test(trimmed)) {
    return true;
  }

  const lower = trimmed.toLowerCase();
  const hintLower = (promptHint || '').toLowerCase();
  const suspiciousOutros = [
    'thank you for watching',
    'thanks for watching',
    'please subscribe',
    'subtitles by',
    'amara.org',
    'ご視聴ありがとう',
    'チャンネル登録',
    '高評価よろしく',
  ];
  for (const phrase of suspiciousOutros) {
    if (lower.includes(phrase) && !hintLower.includes(phrase)) {
      return true;
    }
  }
  return false;
}

function extractWordsFromWhisperSegment(
  item: any,
  txt: string,
  startSec: number,
  endSec: number
): Array<{ word: string; start: number; end: number }> {
  const rawTokens: any[] = Array.isArray(item?.tokens) ? item.tokens : [];
  const tokenCandidates: Array<{ text: string; start: number; end: number }> = [];
  let pendingPiece = '';
  let pendingStart: number | null = null;
  let pendingEnd: number | null = null;

  for (const tk of rawTokens) {
    const tkText = String(tk?.text || '');
    if (!tkText || /^\[_[^\]]+\]$|^<\|[^|]+\|>$/.test(tkText.trim())) continue;

    const rawFrom =
      typeof tk?.offsets?.from === 'number'
        ? tk.offsets.from / 1000
        : tk?.timestamps?.from
          ? parseWhisperClockToSeconds(tk.timestamps.from)
          : NaN;
    const rawTo =
      typeof tk?.offsets?.to === 'number'
        ? tk.offsets.to / 1000
        : tk?.timestamps?.to
          ? parseWhisperClockToSeconds(tk.timestamps.to)
          : NaN;

    if (!Number.isFinite(rawFrom) || !Number.isFinite(rawTo)) continue;
    const s = Math.max(startSec, Math.min(endSec, rawFrom));
    const e = Math.max(s, Math.min(endSec, rawTo));

    if (tkText.includes('\uFFFD')) {
      pendingPiece += tkText.replace(/\uFFFD/g, '');
      if (pendingStart === null) pendingStart = s;
      pendingEnd = e;
      continue;
    }

    const combinedText = pendingPiece + tkText;
    const combStart = pendingStart !== null ? Math.min(pendingStart, s) : s;
    const combEnd = pendingEnd !== null ? Math.max(pendingEnd, e) : e;
    pendingPiece = '';
    pendingStart = null;
    pendingEnd = null;

    if (!combinedText.trim()) continue;
    tokenCandidates.push({ text: combinedText, start: combStart, end: Math.max(combStart + 0.02, combEnd) });
  }

  // Merge leading-space / subword tokens into clean words when timestamps vary meaningfully
  const distinctStarts = new Set(tokenCandidates.map((t) => t.start.toFixed(2)));
  const span = Math.max(0.12, endSec - startSec);
  const firstStart = tokenCandidates[0]?.start ?? startSec;
  const lastEnd = tokenCandidates[tokenCandidates.length - 1]?.end ?? endSec;
  const hasGenuineTokenTiming =
    tokenCandidates.length >= 2 &&
    distinctStarts.size >= 2 &&
    lastEnd - firstStart >= Math.min(0.15, span * 0.12);

  if (hasGenuineTokenTiming) {
    const merged: Array<{ word: string; start: number; end: number }> = [];
    for (const tc of tokenCandidates) {
      const startsNewWord = /^\s/.test(tc.text) || merged.length === 0;
      const cleanTxt = tc.text.trim();
      if (!cleanTxt) continue;
      if (startsNewWord) {
        merged.push({
          word: cleanTxt,
          start: Number(tc.start.toFixed(2)),
          end: Number(Math.max(tc.start + 0.04, tc.end).toFixed(2)),
        });
      } else {
        const prev = merged[merged.length - 1];
        prev.word += cleanTxt;
        prev.end = Number(Math.max(prev.end, tc.end, prev.start + 0.04).toFixed(2));
      }
    }
    if (merged.length > 0) {
      return merged;
    }
  }

  // Fallback proportional split when Whisper binary didn't emit granular token offsets
  const hasSpaces = /\s/.test(txt.trim());
  const pieces = hasSpaces
    ? txt.trim().split(/\s+/).filter(Boolean)
    : txt.trim().split('').filter((ch) => ch.trim().length > 0);
  if (pieces.length === 0) return [];
  const totalChars = pieces.reduce((acc, w) => acc + Math.max(1, w.length), 0);
  let cursor = startSec;
  const out: Array<{ word: string; start: number; end: number }> = [];
  pieces.forEach((piece, idx) => {
    const frac = Math.max(1, piece.length) / Math.max(1, totalChars);
    const wDur = idx === pieces.length - 1 ? Math.max(0.04, endSec - cursor) : Math.max(0.04, span * frac);
    const wEnd = idx === pieces.length - 1 ? endSec : Math.min(endSec, cursor + wDur);
    out.push({
      word: piece,
      start: Number(cursor.toFixed(2)),
      end: Number(Math.max(cursor + 0.04, wEnd).toFixed(2)),
    });
    cursor = wEnd;
  });
  return out;
}

export async function transcribeWithLocalWhisperCli(params: {
  envFilePath: string;
  ffmpegPath: string;
  audioBase64: string;
  mimeType: string;
  requestedModel: string;
  promptHint?: string;
  languageHint?: string;
}): Promise<LocalWhisperVerboseOutput> {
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

  const cleanB64 = params.audioBase64.replace(/^data:[^;]+;base64,/, '');
  const audioBuf = Buffer.from(cleanB64, 'base64');
  const langArg =
    params.languageHint && /^[a-z]{2,4}$/i.test(params.languageHint.trim())
      ? params.languageHint.trim().toLowerCase()
      : 'auto';

  const audioHash = crypto.createHash('sha1').update(audioBuf).digest('hex');
  const cacheKey = `${audioHash}::${chosenModel.id}::${langArg}`;

  const cached = whisperCliCache.get(cacheKey);
  if (cached && Date.now() - cached.ts <= WHISPER_RESULT_CACHE_TTL_MS) {
    return cached.data;
  }

  const inFlight = inFlightWhisperJobs.get(cacheKey);
  if (inFlight) {
    return await inFlight;
  }

  const jobPromise = (async (): Promise<LocalWhisperVerboseOutput> => {
    const tmpDir = os.tmpdir();
    const uid = crypto.randomBytes(6).toString('hex');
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
      fs.writeFileSync(inputFile, audioBuf);

      // Apply vocal-clarity band-pass + dynamic leveling so quiet verses aren't missed and sub-bass kicks don't confuse Whisper
      try {
        await execFileAsync(
          params.ffmpegPath,
          [
            '-y',
            '-i',
            inputFile,
            '-af',
            'highpass=f=90,lowpass=f=7600,dynaudnorm=f=150:g=15',
            '-ar',
            '16000',
            '-ac',
            '1',
            '-c:a',
            'pcm_s16le',
            wavFile,
          ],
          { timeout: 60000 }
        );
      } catch {
        await execFileAsync(
          params.ffmpegPath,
          ['-y', '-i', inputFile, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wavFile],
          { timeout: 60000 }
        );
      }

      const cpuCount = Math.max(2, Math.min(8, os.cpus().length || 4));
      const cleanPrompt =
        params.promptHint &&
        params.promptHint.trim() &&
        !/[\[{]"i":|Align vocal|Output JSON|Karaoke word/i.test(params.promptHint)
          ? params.promptHint.trim().slice(0, 200)
          : '';

      const buildCliArgs = (jsonFlag: '-ojf' | '-oj', enhanced: boolean, forceCpuFlag = false) => {
        const args = [
          '-m',
          chosenModel.filePath,
          '-f',
          wavFile,
          '-l',
          langArg,
          '-t',
          String(cpuCount),
          jsonFlag,
          '-of',
          outPrefix,
        ];
        if (enhanced) {
          args.push(
            '-bs',
            '5',
            '-mc',
            '0',
            '-ml',
            '42',
            '-sow',
            '--suppress-nst',
            '--entropy-thold',
            '2.4',
            '--no-speech-thold',
            '0.55'
          );
        }
        if (forceCpuFlag) {
          args.push('-ng');
        }
        if (cleanPrompt) {
          args.push('--prompt', cleanPrompt);
        }
        return args;
      };

      const runWhisperBinaryWithJsonFallback = async (exePath: string, forceCpuFlag = false) => {
        const execOpts = {
          cwd: path.dirname(exePath),
          maxBuffer: 32 * 1024 * 1024,
        };
        const variants: Array<{ jsonFlag: '-ojf' | '-oj'; enhanced: boolean }> = [
          { jsonFlag: '-ojf', enhanced: true },
          { jsonFlag: '-ojf', enhanced: false },
          { jsonFlag: '-oj', enhanced: false },
        ];
        let lastRunErr: any = null;
        for (const v of variants) {
          try {
            await execFileAsync(exePath, buildCliArgs(v.jsonFlag, v.enhanced, forceCpuFlag), execOpts);
            if (fs.existsSync(outJsonFile)) return;
          } catch (runErr: any) {
            lastRunErr = runErr;
            if (fs.existsSync(outJsonFile)) return;
          }
        }
        if (!fs.existsSync(outJsonFile)) {
          throw lastRunErr || new Error('Offline Whisper finished without producing transcription output.');
        }
      };

      try {
        console.log(
          `Running Offline Whisper (${chosenModel.id}, backend=${status.engineBackend}, gpu=${status.hardware.bestGpu?.name || 'CPU'}, lang=${langArg})`
        );
        await runWhisperBinaryWithJsonFallback(status.enginePath!, false);
      } catch (primaryErr: any) {
        if (status.cpuFallbackEnginePath) {
          console.warn(
            `GPU Whisper (${status.engineBackend}) unavailable/failed (${primaryErr?.message || primaryErr}); falling back automatically to CPU engine...`
          );
          await runWhisperBinaryWithJsonFallback(status.cpuFallbackEnginePath, true);
        } else if (status.engineBackend !== 'cpu') {
          console.warn(
            `GPU Whisper execution failed (${primaryErr?.message || primaryErr}); retrying in CPU mode (-ng)...`
          );
          await runWhisperBinaryWithJsonFallback(status.enginePath!, true);
        } else {
          throw primaryErr;
        }
      }

      const parsed = JSON.parse(fs.readFileSync(outJsonFile, 'utf8'));
      const rawItems: any[] = Array.isArray(parsed?.transcription) ? parsed.transcription : [];

      const segments: Array<{ start: number; end: number; text: string }> = [];
      const words: Array<{ word: string; start: number; end: number }> = [];

      for (const item of rawItems) {
        const txt = String(item?.text || '').trim();
        if (!txt || isWhisperHallucinationOrMusicTag(txt, cleanPrompt)) continue;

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

        words.push(...extractWordsFromWhisperSegment(item, txt, startSec, endSec));
      }

      const result: LocalWhisperVerboseOutput = {
        text: segments.map((s) => s.text).join(' '),
        duration: segments.length > 0 ? segments[segments.length - 1].end : undefined,
        segments,
        words,
      };

      // Cache up to 6 entries
      if (whisperCliCache.size >= 6) {
        const oldestKey = whisperCliCache.keys().next().value;
        if (oldestKey) whisperCliCache.delete(oldestKey);
      }
      whisperCliCache.set(cacheKey, { ts: Date.now(), data: result });
      return result;
    } finally {
      for (const f of [inputFile, wavFile, outJsonFile]) {
        try {
          if (fs.existsSync(f)) fs.unlinkSync(f);
        } catch {
          // ignore cleanup
        }
      }
    }
  })();

  inFlightWhisperJobs.set(cacheKey, jobPromise);
  try {
    return await jobPromise;
  } finally {
    inFlightWhisperJobs.delete(cacheKey);
  }
}
