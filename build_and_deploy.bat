@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion
cd /d "%~dp0"

echo ====================================================================
echo   СБОРКА И ПУБЛИКАЦИЯ ЗАШИФРОВАННОГО РЕЛИЗА // ОСОБНЯК БЕЗМОЛВИЕ
echo ====================================================================

where python >nul 2>nul
if %errorlevel% neq 0 (
    echo [ОШИБКА] Python не найден в PATH. Установите Python 3.10+.
    pause
    exit /b 1
)

python -c "import cryptography" >nul 2>nul
if %errorlevel% neq 0 (
    echo [ИНФО] Устанавливаю библиотеку cryptography...
    python -m pip install cryptography
    if %errorlevel% neq 0 (
        echo [ОШИБКА] Не удалось установить cryptography.
        pause
        exit /b 1
    )
)

echo [1/3] Очистка старой сборки и шифрование ассетов в dist_encrypted...
if exist "dist_encrypted" rmdir /s /q "dist_encrypted"
python encrypt_assets.py
if %errorlevel% neq 0 (
    echo [ОШИБКА] Скрипт шифрования завершился с ошибкой.
    pause
    exit /b 1
)

where git >nul 2>nul
if %errorlevel% neq 0 (
    echo [ПРЕДУПРЕЖДЕНИЕ] Git не найден. Сборка готова локально в папке dist_encrypted.
    pause
    exit /b 0
)

git rev-parse --is-inside-work-tree >nul 2>nul
if %errorlevel% neq 0 (
    echo [ИНФО] Текущая папка не является git-репозиторием.
    echo Сборка готова локально в папке dist_encrypted.
    pause
    exit /b 0
)

for /f "delims=" %%i in ('git config --get remote.origin.url 2^>nul') do set REMOTE_URL=%%i
if "%REMOTE_URL%"=="" (
    echo [ИНФО] Удалённый репозиторий origin не настроен.
    echo Сборка готова локально в папке dist_encrypted.
    pause
    exit /b 0
)

echo.
set "DEPLOY_BRANCH=gh-pages"
set /p "USER_BRANCH=Введите ветку для публикации [по умолчанию: gh-pages]: "
if not "%USER_BRANCH%"=="" set "DEPLOY_BRANCH=%USER_BRANCH%"

set /p "CONFIRM_PUSH=Опубликовать dist_encrypted в %REMOTE_URL% (ветка %DEPLOY_BRANCH%)? [Y/n]: "
if /i "%CONFIRM_PUSH%"=="n" (
    echo [ИНФО] Публикация пропущена. Файлы готовы в dist_encrypted.
    pause
    exit /b 0
)

echo [2/3] Подготовка коммита в dist_encrypted...
pushd "dist_encrypted"
if exist ".git" rmdir /s /q ".git"
git init -q
git checkout -b "%DEPLOY_BRANCH%" -q
git add -A
git commit -m "Deploy encrypted runtime vault build" -q

echo [3/3] Отправка в удалённый репозиторий (%DEPLOY_BRANCH%)...
git push --force "%REMOTE_URL%" "%DEPLOY_BRANCH%"
set PUSH_ERR=%errorlevel%
popd

if %PUSH_ERR% neq 0 (
    echo [ОШИБКА] Не удалось отправить изменения в %REMOTE_URL%. Проверьте права доступа git.
    pause
    exit /b 1
)

echo.
echo [ГОТОВО] Зашифрованная сборка успешно опубликована в ветку %DEPLOY_BRANCH%!
pause
