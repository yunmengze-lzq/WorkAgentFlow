@echo off
chcp 65001 >nul
title Agent Workbench
pushd "%~dp0" || exit /b 1
"runtime\node.exe" --import tsx desktop.mjs
if errorlevel 1 pause
popd
