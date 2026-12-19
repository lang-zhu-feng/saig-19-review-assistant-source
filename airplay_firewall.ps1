param([ValidateSet('menu','add','remove','check')][string]$Action='menu')
$ErrorActionPreference='Stop'
$receiver = Join-Path $env:LOCALAPPDATA 'XiaoTao19\AirPlay\AirBridge-0.3.0\backend\uxplay.exe'
$prefix = 'XiaoTao19-AirPlay-Private-'
$ports = @{TCP=@('47919-47921'); UDP=@('5353','47919-47921')}
function Test-TaoReceiver {
    if (!(Test-Path -LiteralPath $receiver -PathType Leaf) -or
        (Get-FileHash -LiteralPath $receiver -Algorithm SHA256).Hash -ne 'e1fbca6b1b6e5a30887230259a4ad04a2559c36ba350284e7e46bb14426d7217') {
        throw '未找到已校验的接收器。请先运行「安装iPhone接收器.cmd」。'
    }
}
function Show-TaoNetwork {
    Get-NetConnectionProfile | Format-Table InterfaceAlias,NetworkCategory -AutoSize
    Get-NetFirewallRule -Name ($prefix+'*') -ErrorAction SilentlyContinue | Format-Table Name,Profile,Enabled,Action -AutoSize
}
if ($Action -eq 'check') {
    Test-TaoReceiver
    Show-TaoNetwork
    return
}
if ($Action -eq 'menu') {
    Show-TaoNetwork
    Write-Host '仅在自己的可信网络使用。请先在 Windows 中将所用网络设为专用 (Private)。'
    Write-Host '只为本机小陶接收器开放专用网络、本地子网的 TCP 47919-47921 和 UDP 5353、47919-47921。'
    Write-Host '公用网络规则和网络类型保持不变。'
    $answer=Read-Host '输入 1 添加规则，输入 2 撤销本工具添加的规则，直接回车退出'
    if ($answer -eq '1') { $Action='add' }
    elseif ($answer -eq '2') { $Action='remove' }
    else { return }
}
if ($Action -eq 'add') {
    Test-TaoReceiver
    if (!(Get-NetConnectionProfile | Where-Object { $_.NetworkCategory -eq 'Private' })) {
        throw '未发现已连接的专用网络。请先切换到自己的可信专用网络。'
    }
}
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
$principal=[Security.Principal.WindowsPrincipal]::new($identity)
if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $proc=Start-Process -FilePath "$PSHOME\powershell.exe" -ArgumentList "-NoProfile -File `"$PSCommandPath`" -Action $Action" -Verb RunAs -Wait -PassThru
    if ($proc.ExitCode -ne 0) { throw '规则未能完整更新。请检查管理员授权和接收器安装。' }
    Show-TaoNetwork
    return
}
foreach ($protocol in 'TCP','UDP') {
    $name=$prefix+$protocol
    $rule=Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue
    if ($rule) {
        $program=($rule | Get-NetFirewallApplicationFilter).Program
        if ($program -ne $receiver) { throw '发现同名的其他程序规则，未修改。' }
        $rule | Remove-NetFirewallRule
    }
    if ($Action -eq 'add') {
        New-NetFirewallRule -Name $name -DisplayName "小陶掌柜 iPhone 投屏 ($protocol)" -Direction Inbound -Action Allow -Enabled True -Program $receiver -Profile Private -RemoteAddress LocalSubnet -Protocol $protocol -LocalPort $ports[$protocol] | Out-Null
    }
}
Show-TaoNetwork

