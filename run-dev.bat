@echo off
cd /d "%~dp0"
if not exist node_modules call npm install --ignore-scripts
if not exist node_modules\electron\dist call node node_modules\electron\install.js
call npm start
