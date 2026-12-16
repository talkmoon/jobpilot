@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist node_modules (
  echo 首次运行，正在安装依赖，请稍候...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo.
    echo 依赖安装失败。请确认已安装 Node.js 20 或更高版本，并检查网络。
    pause
    exit /b 1
  )
)

echo.
echo 正在启动 JobPilot，请在浏览器中打开终端显示的本地地址...
echo.
call npm start
pause
