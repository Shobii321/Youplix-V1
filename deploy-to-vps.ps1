# Youplix V1 - PowerShell Quick Deploy Script
param (
    [string]$VpsIp = "169.58.248.152",
    [string]$VpsUser = "root"
)

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  YOUPLIX V1 - UPLOAD TO VPS: $VpsUser@$VpsIp" -ForegroundColor Yellow
Write-Host "==========================================================" -ForegroundColor Cyan

$CurrentDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $CurrentDir

# 1. Create clean package
Write-Host "📦 Creating youplix-v1.tar.gz package..." -ForegroundColor Green
tar.exe -czf youplix-v1.tar.gz bot.js config.json ecosystem.config.js package.json package-lock.json deploy-vps.sh lib tests ARCHITECTURE.md DEVELOPMENT_PROGRESS.md

if (-not (Test-Path "youplix-v1.tar.gz")) {
    Write-Host "❌ Failed to create youplix-v1.tar.gz!" -ForegroundColor Red
    exit 1
}

# 2. Upload to VPS via SCP
Write-Host "`n🚀 Uploading youplix-v1.tar.gz to VPS ($VpsUser@$VpsIp)..." -ForegroundColor Green
Write-Host "👉 Password maange to yeh paste karein: Shobii@11162" -ForegroundColor Yellow
scp -P 22 youplix-v1.tar.gz "${VpsUser}@${VpsIp}:/root/"

if ($LASTEXITCODE -eq 0) {
    Write-Host "`n✅ Upload complete!" -ForegroundColor Green
    Write-Host "👉 Ab VPS me connect hone ke liye yeh command chalayein:" -ForegroundColor Cyan
    Write-Host "   ssh ${VpsUser}@${VpsIp}" -ForegroundColor White
    Write-Host "👉 Phir VPS terminal me yeh paste karein:" -ForegroundColor Cyan
    Write-Host "   mkdir -p /root/Youplix-V1 && tar -xzf /root/youplix-v1.tar.gz -C /root/Youplix-V1 && cd /root/Youplix-V1 && bash deploy-vps.sh" -ForegroundColor White
} else {
    Write-Host "❌ SCP upload failed. Please verify password." -ForegroundColor Red
}
