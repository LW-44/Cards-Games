# 21 点游戏数据库自动备份脚本（Windows PowerShell）
# 用法：powershell -ExecutionPolicy Bypass -File scripts\backup.ps1 -Keep 14

param([int]$Keep = 14)

$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$Db = Join-Path $Root "data\blackjack.db"
$BackupDir = Join-Path $Root "backup"
$Stamp = Get-Date -Format "yyyyMMdd_HHmmss"

if (-not (Test-Path $Db)) {
    Write-Host "[跳过] 未找到数据库文件 $Db"
    exit 0
}

if (-not (Test-Path $BackupDir)) { New-Item -ItemType Directory -Path $BackupDir | Out-Null }

Copy-Item $Db (Join-Path $BackupDir "blackjack-$Stamp.db")
Write-Host "[完成] 备份 → $(Join-Path $BackupDir "blackjack-$Stamp.db")"

# 清理旧备份，保留最近 Keep 份
$files = Get-ChildItem $BackupDir -Filter "blackjack-*.db" | Sort-Object LastWriteTime -Descending
if ($files.Count -gt $Keep) {
    $files | Select-Object -Skip $Keep | ForEach-Object {
        Remove-Item $_.FullName
        Write-Host "[清理] 删除旧备份 $($_.Name)"
    }
}

Write-Host "[完成] 当前备份数：$((Get-ChildItem $BackupDir -Filter 'blackjack-*.db').Count)"
