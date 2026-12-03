@echo off
title FREEDAYZZ PULSE - Telemetry Lab Launcher
cd /d "%~dp0"

echo ============================================================================
echo   FREEDAYZZ PULSE // RUNNING TELEMETRY LAB
echo ============================================================================
echo.

where node >nul 2>&1
if %errorlevel% neq 0 (
  echo [ERROR] Node.js belum terinstal di komputer ini!
  echo Silakan unduh dan instal Node.js LTS (v20+) dari: https://nodejs.org
  echo Lalu jalankan ulang file START-APLIKASI.bat ini.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/2] Menginstal dependensi pertama kali (npm install)...
  echo       Mohon tunggu 1-2 menit...
  call npm install
  if %errorlevel% neq 0 (
    echo [ERROR] Gagal menjalankan npm install. Pastikan koneksi internet aktif.
    pause
    exit /b 1
  )
) else (
  echo [1/2] Dependensi node_modules sudah siap.
)

echo.
echo [2/2] Menyalakan server lokal di http://localhost:3000 ...
echo       Browser akan terbuka otomatis dalam beberapa detik.
echo       (Biarkan jendela hitam ini tetap terbuka selama aplikasi digunakan)
echo.

start "" cmd /c "timeout /t 4 /nobreak >nul && start http://localhost:3000"
call npm run dev
pause
