@echo off
rem Startet das gleichnamige Skript mit Administratorrechten.
powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process powershell -Verb RunAs -ArgumentList '-NoExit -NoProfile -ExecutionPolicy Bypass -File \"%~dp0arbeitsplatz-einrichten.ps1\"'"
