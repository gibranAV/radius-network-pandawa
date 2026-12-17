@echo off
chcp 65001 >nul
cd /d "%~dp0"

rem ============================================================
rem  BACKUP DATABASE - BILLING NETWORK (BNP)
rem
rem  Cara pakai:
rem    backup-db.bat                -> interaktif (berhenti di akhir)
rem    backup-db.bat --auto         -> tanpa jeda, untuk Task Scheduler
rem
rem  Lokasi backup diatur lewat DB_BACKUP_DIR di .env:
rem    - kosong                 -> folder lokal "backup\" (default)
rem    - D:\Backup              -> folder disk lain
rem    - \\NAS\share\backup     -> folder jaringan (shared folder)
rem    - %USERPROFILE%\OneDrive\Backup -> folder sinkron cloud
rem    - satu folder lagi via DB_BACKUP_DIR_2 (opsional, cadangan ganda)
rem
rem  Backup SELALU .sql (untuk restore) dan .zip (untuk dikirim/arsip).
rem ============================================================

set "MODE_AUTO=0"
if /i "%~1"=="--auto" set "MODE_AUTO=1"

if "%MODE_AUTO%"=="0" (
    echo ============================================
    echo   BACKUP DATABASE - BILLING NETWORK
    echo ============================================
    echo.
)

if not exist ".env" (
    echo [GAGAL] File .env tidak ditemukan.
    if "%MODE_AUTO%"=="0" pause
    exit /b 1
)

rem --- Baca konfigurasi dari .env ---
for /f "usebackq tokens=1,* delims==" %%A in (".env") do (
    if /i "%%A"=="DB_NAME" set "DB_NAME=%%B"
    if /i "%%A"=="DB_USER" set "DB_USER=%%B"
    if /i "%%A"=="DB_PASSWORD" set "DB_PASS=%%B"
    if /i "%%A"=="DB_HOST" set "DB_HOST=%%B"
    if /i "%%A"=="DB_PORT" set "DB_PORT=%%B"
    if /i "%%A"=="DB_BACKUP_DIR" set "BACKUP_DIR=%%B"
    if /i "%%A"=="DB_BACKUP_DIR_2" set "BACKUP_DIR_2=%%B"
    if /i "%%A"=="DB_BACKUP_RETENTION_DAYS" set "RETENSI=%%B"
)

if "%DB_NAME%"=="" set "DB_NAME=pandawa_radius"
if "%DB_USER%"=="" set "DB_USER=postgres"
if "%DB_HOST%"=="" set "DB_HOST=127.0.0.1"
if "%DB_PORT%"=="" set "DB_PORT=5432"
if "%BACKUP_DIR%"=="" set "BACKUP_DIR=backup"
if "%RETENSI%"=="" set "RETENSI=14"

rem --- Cari pg_dump ---
set "PGDUMP="
for %%V in (17 16 15 14 13 12) do (
    if exist "C:\Program Files\PostgreSQL\%%V\bin\pg_dump.exe" (
        if not defined PGDUMP set "PGDUMP=C:\Program Files\PostgreSQL\%%V\bin\pg_dump.exe"
    )
)
if not defined PGDUMP (
    for /f "delims=" %%P in ('where pg_dump 2^>nul') do (
        if not defined PGDUMP set "PGDUMP=%%P"
    )
)
if not defined PGDUMP (
    echo [GAGAL] pg_dump tidak ditemukan. Pastikan PostgreSQL terpasang.
    if "%MODE_AUTO%"=="0" pause
    exit /b 1
)

rem --- Siapkan folder tujuan utama ---
if not exist "%BACKUP_DIR%" mkdir "%BACKUP_DIR%" 2>nul
if not exist "%BACKUP_DIR%" (
    echo [GAGAL] Tidak dapat membuat folder backup: %BACKUP_DIR%
    if "%MODE_AUTO%"=="0" pause
    exit /b 1
)

rem --- Nama file dengan tanggal dan jam ---
for /f "delims=" %%I in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd_HHmmss"') do set "STAMP=%%I"
if "%STAMP%"=="" set "STAMP=manual"
set "FILENAME=%DB_NAME%_%STAMP%.sql"
set "FILE=%BACKUP_DIR%\%FILENAME%"

if "%MODE_AUTO%"=="0" (
    echo Database : %DB_NAME%
    echo Host     : %DB_HOST%:%DB_PORT%
    echo User     : %DB_USER%
    echo Tujuan   : %FILE%
    echo.
    echo Membuat backup...
    echo.
)

set "PGPASSWORD=%DB_PASS%"
"%PGDUMP%" -h %DB_HOST% -p %DB_PORT% -U %DB_USER% -d %DB_NAME% --no-owner --no-privileges -f "%FILE%"
set "HASIL=%ERRORLEVEL%"
set "PGPASSWORD="

if not "%HASIL%"=="0" (
    echo [GAGAL] Backup tidak berhasil. Periksa pesan error di atas.
    if exist "%FILE%" del "%FILE%"
    if "%MODE_AUTO%"=="0" pause
    exit /b 1
)

rem --- Kompres ke .zip (pakai PowerShell) ---
set "ZIP=%BACKUP_DIR%\%DB_NAME%_%STAMP%.zip"
powershell -NoProfile -Command "Compress-Archive -LiteralPath '%FILE%' -DestinationPath '%ZIP%' -Force" >nul 2>&1
if not exist "%ZIP%" (
    echo [PERINGATAN] Gagal membuat arsip zip, file .sql tetap tersimpan.
)

rem --- Salin ke lokasi cadangan kedua (jika diatur) ---
set "SALIN2=0"
if not "%BACKUP_DIR_2%"=="" (
    if not exist "%BACKUP_DIR_2%" mkdir "%BACKUP_DIR_2%" 2>nul
    if exist "%BACKUP_DIR_2%" (
        copy /y "%FILE%" "%BACKUP_DIR_2%\" >nul 2>&1
        if exist "%ZIP%" copy /y "%ZIP%" "%BACKUP_DIR_2%\" >nul 2>&1
        if exist "%BACKUP_DIR_2%\%FILENAME%" set "SALIN2=1"
    )
)

rem --- Bersihkan backup lama di tiap lokasi ---
forfiles /p "%BACKUP_DIR%" /m "*.sql" /d -%RETENSI% /c "cmd /c del @path" 2>nul
forfiles /p "%BACKUP_DIR%" /m "*.zip" /d -%RETENSI% /c "cmd /c del @path" 2>nul
if not "%BACKUP_DIR_2%"=="" (
    forfiles /p "%BACKUP_DIR_2%" /m "*.sql" /d -%RETENSI% /c "cmd /c del @path" 2>nul
    forfiles /p "%BACKUP_DIR_2%" /m "*.zip" /d -%RETENSI% /c "cmd /c del @path" 2>nul
)

if "%MODE_AUTO%"=="0" (
    echo.
    echo ============================================
    echo   BERHASIL
    echo ============================================
    for %%F in ("%FILE%") do echo File : %%~fF
    for %%F in ("%FILE%") do echo Ukuran : %%~zF byte
    if exist "%ZIP%" for %%F in ("%ZIP%") do echo Arsip : %%~fF
    if "%SALIN2%"=="1" echo Salinan kedua : %BACKUP_DIR_2%
    echo.
    echo Backup lama lebih dari %RETENSI% hari sudah dibersihkan otomatis.
    echo.
    pause
)

exit /b 0
