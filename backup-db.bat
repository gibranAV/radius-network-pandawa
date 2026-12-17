@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================
echo   BACKUP DATABASE - BILLING NETWORK
echo ============================================
echo.

if not exist ".env" (
    echo [GAGAL] File .env tidak ditemukan.
    pause
    exit /b 1
)

rem --- Baca konfigurasi dari .env ---
for /f "usebackq tokens=1,* delims==" %%A in (".env") do (
    if /i "%%A"=="DB_NAME" set "DB_NAME=%%B"
    if /i "%%A"=="DB_USER" set "DB_USER=%%B"
    if /i "%%A"=="DB_PASSWORD" set "DB_PASS=%%B"
    if /i "%%A"=="DB_HOST" set "DB_HOST=%%B"
    if /i "%%A"=="DB_PORT" set "DB_PORT=%%B"
)

if "%DB_NAME%"=="" set "DB_NAME=pandawa_radius"
if "%DB_USER%"=="" set "DB_USER=postgres"
if "%DB_HOST%"=="" set "DB_HOST=127.0.0.1"
if "%DB_PORT%"=="" set "DB_PORT=5432"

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
    pause
    exit /b 1
)

if not exist "backup" mkdir "backup"

rem --- Nama file dengan tanggal dan jam (pakai PowerShell, wmic tidak selalu ada) ---
for /f "delims=" %%I in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd_HHmmss"') do set "STAMP=%%I"
if "%STAMP%"=="" set "STAMP=manual"
set "FILE=backup\%DB_NAME%_%STAMP%.sql"

echo Database : %DB_NAME%
echo Host     : %DB_HOST%:%DB_PORT%
echo User     : %DB_USER%
echo Tujuan   : %FILE%
echo.
echo Membuat backup...
echo.

set "PGPASSWORD=%DB_PASS%"
"%PGDUMP%" -h %DB_HOST% -p %DB_PORT% -U %DB_USER% -d %DB_NAME% --no-owner --no-privileges -f "%FILE%"
set "HASIL=%ERRORLEVEL%"
set "PGPASSWORD="

if not "%HASIL%"=="0" (
    echo.
    echo [GAGAL] Backup tidak berhasil. Periksa pesan error di atas.
    if exist "%FILE%" del "%FILE%"
    pause
    exit /b 1
)

echo.
echo ============================================
echo   BERHASIL
echo ============================================
for %%F in ("%FILE%") do echo File : %%~fF
for %%F in ("%FILE%") do echo Ukuran : %%~zF byte
echo.
echo Backup lama di folder backup akan dibersihkan otomatis (lebih dari 14 hari).
forfiles /p "backup" /m "*.sql" /d -14 /c "cmd /c del @path" 2>nul

echo.
pause
exit /b 0