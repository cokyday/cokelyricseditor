@echo off
setlocal
cd /d "%~dp0"

echo ============================================================
echo   Coke Sync Karaoke Studio - Windows Portable .exe Builder
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 goto :err_no_node

where npm >nul 2>nul
if errorlevel 1 goto :err_no_npm

echo [1/4] Menginstal dependencies project...
call npm install --legacy-peer-deps
if errorlevel 1 goto :err_npm_install

:step2
if exist "node_modules\electron" goto :check_ffmpeg
echo [2/4] Menginstal Electron, electron-builder, dan ffmpeg-static...
call npm install --no-save --legacy-peer-deps electron@^33.3.1 electron-builder@^25.1.8 ffmpeg-static
if errorlevel 1 goto :err_electron_install
goto :step3

:check_ffmpeg
if exist "node_modules\ffmpeg-static\ffmpeg.exe" goto :step2_ok
echo [2/4] Menginstal ffmpeg-static untuk bundel ffmpeg.exe...
call npm install --no-save --legacy-peer-deps ffmpeg-static
if errorlevel 1 goto :err_ffmpeg_install
goto :step3

:step2_ok
echo [2/4] Electron dan ffmpeg-static sudah terpasang.

:step3
echo.
echo [3/4] Build frontend Vite + bundle server + kamus Jepang...
call npm run build:desktop
if errorlevel 1 goto :err_desktop_build

echo.
echo [4/4] Mengemas menjadi Windows Portable .exe...
set "CSC_IDENTITY_AUTO_DISCOVERY=false"
if exist "node_modules\.bin\electron-builder.cmd" goto :run_local_eb
call npx --yes electron-builder --config electron-builder.yml --win portable
if errorlevel 1 goto :err_package_exe
goto :finish

:run_local_eb
call "node_modules\.bin\electron-builder.cmd" --config electron-builder.yml --win portable
if errorlevel 1 goto :err_package_exe

:finish
if not exist "dist-desktop\.env" copy ".env.example" "dist-desktop\.env" >nul 2>nul
echo.
echo ============================================================
echo   SELESAI! File portable ada di folder: dist-desktop\
echo   Buka .exe lalu isi key AI lewat tombol "API Key" atau file .env
echo ============================================================
explorer "dist-desktop"
pause
exit /b 0

:err_no_node
echo [ERROR] Node.js tidak ditemukan! Install Node.js 20+ dari https://nodejs.org
pause
exit /b 1

:err_no_npm
echo [ERROR] npm tidak ditemukan! Pastikan Node.js terpasang lengkap bersama npm.
pause
exit /b 1

:err_npm_install
echo [ERROR] Gagal saat npm install. Cek pesan error di atas.
pause
exit /b 1

:err_electron_install
echo [ERROR] Gagal menginstal electron / electron-builder / ffmpeg-static.
pause
exit /b 1

:err_ffmpeg_install
echo [ERROR] Gagal menginstal ffmpeg-static.
pause
exit /b 1

:err_desktop_build
echo [ERROR] Gagal saat build frontend/backend desktop.
pause
exit /b 1

:err_package_exe
echo [ERROR] Gagal membuat file .exe portable.
pause
exit /b 1
