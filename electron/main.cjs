const { app, BrowserWindow, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const net = require('net');
const { pathToFileURL } = require('url');

let mainWindow = null;
let serverInstance = null;

function getPortableExeDir() {
  if (process.env.PORTABLE_EXECUTABLE_DIR && process.env.PORTABLE_EXECUTABLE_DIR.trim()) {
    return process.env.PORTABLE_EXECUTABLE_DIR.trim();
  }
  if (app.isPackaged) {
    return path.dirname(process.execPath);
  }
  return path.resolve(__dirname, '..');
}

function ensureAndResolvePortableEnv(portableDir) {
  const candidateEnvPath = path.join(portableDir, '.env');
  if (!fs.existsSync(candidateEnvPath)) {
    const starterEnvContent = [
      '# Konfigurasi AI Opsional (cukup isi SALAH SATU key di bawah ini untuk mengaktifkan Transcribe AI & AI Translate).',
      '# File .env ini berada tepat di sebelah file .exe portable Anda dan bisa diedit dengan Notepad kapan saja.',
      '# Jika dibiarkan kosong semua, aplikasi tetap bisa dipakai manual / No-AI (Wiki, LRCLIB, caption YouTube, import .LRC/.VTT).',
      '',
      '# Pilihan provider utama: auto | gemini | groq | openrouter | openai | custom | whisper',
      'AI_PROVIDER="auto"',
      '',
      '# 1. Google Gemini (https://aistudio.google.com/apikey)',
      'GEMINI_API_KEY=""',
      '',
      '# 2. Groq - Ada tier gratis untuk Whisper + Llama (https://console.groq.com/keys)',
      'GROQ_API_KEY=""',
      '',
      '# 3. OpenRouter (https://openrouter.ai/keys)',
      'OPENROUTER_API_KEY=""',
      '',
      '# 4. OpenAI (https://platform.openai.com/api-keys)',
      'OPENAI_API_KEY=""',
      '',
      '# 5. AI Lokal / Custom OpenAI-compatible (misal Ollama: http://127.0.0.1:11434/v1)',
      'CUSTOM_AI_BASE_URL=""',
      'CUSTOM_AI_API_KEY=""',
      'CUSTOM_AI_MODEL=""',
      '',
      '# 6. Offline Whisper Server (misal faster-whisper-server / Speaches: http://127.0.0.1:8000/v1)',
      'LOCAL_WHISPER_BASE_URL=""',
      'LOCAL_WHISPER_MODEL="Systran/faster-whisper-small"',
      '',
    ].join('\n');
    try {
      fs.writeFileSync(candidateEnvPath, starterEnvContent, 'utf8');
    } catch {
      // Folder may be read-only (e.g., Program Files); fallback gracefully
      const fallbackEnvPath = path.join(app.getPath('userData'), '.env');
      try {
        if (!fs.existsSync(fallbackEnvPath)) {
          fs.writeFileSync(fallbackEnvPath, starterEnvContent, 'utf8');
        }
        return fallbackEnvPath;
      } catch {
        return candidateEnvPath;
      }
    }
  }
  return candidateEnvPath;
}

function resolveExistingDir(candidates) {
  for (const dir of candidates) {
    if (dir && fs.existsSync(dir)) return dir;
  }
  return candidates[0] || '';
}

function tryBindLocalPort(port) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => resolve(null));
    tester.listen(port, '127.0.0.1', () => {
      const addr = tester.address();
      const freePort = typeof addr === 'object' && addr ? addr.port : port;
      tester.close(() => resolve(freePort));
    });
  });
}

async function findAvailablePort(preferredPorts = [3000, 3456, 4321, 5179, 8300]) {
  for (const candidate of preferredPorts) {
    const bound = await tryBindLocalPort(candidate);
    if (bound !== null) return bound;
  }
  const ephemeral = await tryBindLocalPort(0);
  return ephemeral || 0;
}

async function bootApp() {
  const portableDir = getPortableExeDir();
  const portableEnvPath = ensureAndResolvePortableEnv(portableDir);

  process.env.NODE_ENV = 'production';
  process.env.IS_ELECTRON_APP = '1';
  process.env.PORTABLE_ENV_PATH = portableEnvPath;

  const resourcesRoot = process.resourcesPath || path.resolve(__dirname, '..');
  const exeName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const distDir = resolveExistingDir([
    path.join(resourcesRoot, 'dist'),
    path.resolve(__dirname, '..', 'dist'),
  ]);
  const kuromojiDictDir = resolveExistingDir([
    path.join(resourcesRoot, 'kuromoji', 'dict'),
    path.join(resourcesRoot, 'app.asar.unpacked', 'node_modules', 'kuromoji', 'dict'),
    path.resolve(__dirname, '..', 'node_modules', 'kuromoji', 'dict'),
  ]);
  const ffmpegBinaryPath = resolveExistingDir([
    path.join(portableDir, exeName),
    path.join(resourcesRoot, 'bin', exeName),
    path.join(resourcesRoot, exeName),
    path.join(resourcesRoot, 'app.asar.unpacked', 'node_modules', 'ffmpeg-static', exeName),
    path.resolve(__dirname, '..', 'dist-electron', 'bin', exeName),
    path.resolve(__dirname, '..', 'node_modules', 'ffmpeg-static', exeName),
  ]);

  process.env.KARAOKE_DIST_DIR = distDir;
  process.env.KUROMOJI_DICT_DIR = kuromojiDictDir;
  if (ffmpegBinaryPath && fs.existsSync(ffmpegBinaryPath)) {
    process.env.FFMPEG_PATH = ffmpegBinaryPath;
  }

  const freePort = await findAvailablePort([3000, 3456, 4321, 5179, 8300]);
  process.env.PORT = String(freePort);

  const serverEntry = path.resolve(__dirname, '..', 'dist-electron', 'server.mjs');
  const serverModule = await import(pathToFileURL(serverEntry).href);
  const started = await serverModule.startServer(freePort);
  serverInstance = started.server;

  const appUrl = `http://127.0.0.1:${started.port}`;
  const windowIcon = fs.existsSync(path.join(__dirname, 'icon.png'))
    ? path.join(__dirname, 'icon.png')
    : undefined;

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: '#09090b',
    autoHideMenuBar: true,
    icon: windowIcon,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://127.0.0.1') || url.startsWith('http://localhost')) {
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.loadURL(appUrl);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  bootApp().catch((err) => {
    dialog.showErrorBox(
      'Failed to Start Application',
      `Could not start local server:\n${err && err.message ? err.message : String(err)}`
    );
    app.quit();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('will-quit', () => {
  if (serverInstance && typeof serverInstance.close === 'function') {
    try {
      serverInstance.close();
    } catch {
      // ignore close errors
    }
  }
});
