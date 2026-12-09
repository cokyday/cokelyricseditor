@echo off
setlocal
cd /d "%~dp0"
echo ============================================================
echo   Coke Sync Karaoke Studio - Windows Portable .exe Builder
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js tidak ditemukan! Install Node.js 20+ terlebih dahulu dari https://nodejs.org
  pause
  exit /b 1
)

echo [1/4] Menginstal dependencies project...
call npm install --legacy-peer-deps
if errorlevel 1 (
  echo [ERROR] Gagal menjalankan npm install. Cek pesan error di atas.
  pause
  exit /b 1
)

if not exist "node_modules\electron" (
  echo [2/4] Menginstal Electron, electron-builder, dan ffmpeg-static...
  call npm install --no-save --legacy-peer-deps electron@^33.3.1 electron-builder@^25.1.8 ffmpeg-static
  if errorlevel 1 (
    echo [ERROR] Gagal menginstal electron / electron-builder / ffmpeg-static.
    pause
    exit /b 1
  )
) else if not exist "node_modules\ffmpeg-static\ffmpeg.exe" (
  echo [2/4] Menginstal ffmpeg-static (bundel ffmpeg.exe)...
  call npm install --no-save --legacy-peer-deps ffmpeg-static
  if errorlevel 1 (
    echo [ERROR] Gagal menginstal ffmpeg-static.
    pause
    exit /b 1
  )
) else (
  echo [2/4] Electron ^& ffmpeg-static sudah terpasang.
)

echo [3/4] Build frontend (Vite) + bundle server + kamus Jepang...
call npm run build:desktop
if errorlevel 1 (
  echo [ERROR] Gagal saat build frontend/backend desktop.
  pause
  exit /b 1
)

echo [4/4] Mengemas menjadi Windows Portable .exe...
if exist "node_modules\.bin\electron-builder.cmd" (
  call "node_modules\.bin\electron-builder.cmd" --config electron-builder.yml --win portable
) else (
  call npx --yes electron-builder --config electron-builder.yml --win portable
)
if errorlevel 1 (
  echo [ERROR] Gagal membuat file .exe portable.
  pause
  exit /b 1
)

if not exist "dist-desktop\.env" (
  copy ".env.example" "dist-desktop\.env" >nul 2>nul
)

echo.
echo ============================================================
echo   SELESAI! File portable ada di folder: dist-desktop\
echo   Letakkan file .env berisi GEMINI_API_KEY di sebelah .exe
echo ============================================================
explorer "dist-desktop"
pause
