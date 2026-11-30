@echo off
title INO1 Provera
cd /d "%~dp0"

if not exist "node_modules" (
  echo Prvo pokretanje - instaliram pakete...
  npm install --production
)

start "" "http://localhost:3001"
node server.js
pause