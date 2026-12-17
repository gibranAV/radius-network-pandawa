@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================
echo   SIMPAN PERUBAHAN KE GITHUB
echo ============================================
echo.

git add -A
if errorlevel 1 goto gagal

git diff --cached --quiet
if not errorlevel 1 (
    echo Tidak ada perubahan baru untuk disimpan.
    echo.
    pause
    exit /b 0
)

echo File yang akan disimpan:
echo --------------------------------------------
git --no-pager diff --cached --name-status
echo --------------------------------------------
echo.

set "PESAN=%~1"
if "%PESAN%"=="" set "PESAN=Update %DATE% %TIME%"

git --no-pager commit -m "%PESAN%"
if errorlevel 1 goto gagal

echo.
echo Mengirim ke GitHub...
git --no-pager push
if errorlevel 1 goto gagal

echo.
echo ============================================
echo   SELESAI - Perubahan sudah aman di GitHub
echo ============================================
echo.
pause
exit /b 0

:gagal
echo.
echo ============================================
echo   GAGAL - Periksa pesan error di atas
echo ============================================
echo.
pause
exit /b 1
