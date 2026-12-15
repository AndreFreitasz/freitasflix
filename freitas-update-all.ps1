<#
  Freitas+: atualiza tudo de uma vez, a partir do PC (o mesmo PC do Apps2Samsung).

    1. Servidor: roda o freitas-update.sh (web, celulares, navegador e Fire TV,
       que carregam as telas do servidor). Reinicia o Jellyfin.
    2. TVs Samsung: baixa o Freitas-Samsung.wgt mais novo e instala em cada TV com o
       apps2samsung-cli (assina para cada TV, como o app do Apps2Samsung).
    3. Fire TV (opcional): fecha e reabre o Freitas+ para carregar a versão nova.

  Uso (PowerShell):
    .\freitas-update-all.ps1                 tudo
    .\freitas-update-all.ps1 -SkipServer     só as TVs
    .\freitas-update-all.ps1 -SkipTVs        só o servidor (e o Fire TV)

  Antes da primeira vez, ajuste a seção CONFIGURAÇÃO abaixo.
#>
param(
    [switch]$SkipServer,
    [switch]$SkipTVs,
    # Reinstala por cima mesmo quando a TV recusa atualizar (apaga o login do app na TV)
    [switch]$Replace
)

# ---------------- CONFIGURAÇÃO ----------------
# Usuário e IP do servidor, para o ssh (ex.: "andre@192.168.1.250")
$Server = "USUARIO@192.168.1.250"
# IPs das TVs Samsung (Developer Mode ligado, Host PC IP = o IP deste PC)
$TVs = [ordered]@{ "Quarto" = "192.168.1.17"; "Sala" = "192.168.1.15" }
# Caminho do apps2samsung-cli.exe (página de releases do Apps2Samsung no GitHub)
$Cli = "$env:LOCALAPPDATA\Apps2Samsung\apps2samsung-cli.exe"
# Fire TV: IP para reabrir o app pelo adb (deixe "" para pular). Precisa de "Depuração ADB"
# ligada no Fire TV e do adb instalado (winget install Google.PlatformTools).
$FireTv = ""
# ----------------------------------------------

$Release = "https://github.com/AndreFreitasz/freitasflix/releases/download/freitas-latest"
$UpdateCmd = "curl -fsSL https://raw.githubusercontent.com/AndreFreitasz/freitasflix/freitas/freitas-update.sh | sudo sh"
$results = [System.Collections.Generic.List[object]]::new()
function Add-Result($what, $ok, $note) { $results.Add([pscustomobject]@{ Dispositivo = $what; Resultado = $(if ($ok) { "OK" } else { "FALHOU" }); Detalhe = $note }) }

# 1. Servidor
if (-not $SkipServer) {
    if ($Server -like "USUARIO@*") { Write-Host "Ajuste `$Server no topo do script (usuário do servidor)." -ForegroundColor Yellow; exit 2 }
    Write-Host "`n== Servidor ($Server) ==" -ForegroundColor Cyan
    Write-Host "O Jellyfin vai reiniciar. O servidor pode pedir a senha do sudo." -ForegroundColor Yellow
    ssh -t $Server $UpdateCmd
    Add-Result "Servidor" ($LASTEXITCODE -eq 0) $(if ($LASTEXITCODE -eq 0) { "web, celulares e Fire TV atualizados" } else { "o comando de atualização falhou (código $LASTEXITCODE)" })
}

# 2. TVs Samsung
if (-not $SkipTVs) {
    Write-Host "`n== TVs Samsung ==" -ForegroundColor Cyan
    if (-not (Test-Path $Cli)) {
        $found = Get-Command apps2samsung-cli -ErrorAction SilentlyContinue
        if ($found) { $Cli = $found.Source } else {
            Write-Host "Não achei o apps2samsung-cli. Baixe o apps2samsung-cli para Windows na página de releases do Apps2Samsung e ajuste `$Cli." -ForegroundColor Yellow
            foreach ($name in $TVs.Keys) { Add-Result "TV $name" $false "apps2samsung-cli não encontrado" }
            $TVs = @{}
        }
    }
    if ($TVs.Count) {
        $wgt = Join-Path $env:TEMP "Freitas-Samsung.wgt"
        Write-Host "Baixando o Freitas-Samsung.wgt mais novo..."
        Invoke-WebRequest "$Release/Freitas-Samsung.wgt" -OutFile $wgt -UseBasicParsing
        foreach ($name in $TVs.Keys) {
            $ip = $TVs[$name]
            Write-Host "`n-- TV $name ($ip) --"
            if (-not (Test-Connection $ip -Count 1 -Quiet)) { Add-Result "TV $name" $false "não respondeu: a TV está ligada e na mesma rede?"; continue }
            $cliArgs = @("install", $wgt, "--tv", $ip, "--yes")
            if ($Replace) { $cliArgs += "--replace" }
            & $Cli @cliArgs
            switch ($LASTEXITCODE) {
                0 { Add-Result "TV $name" $true "Freitas+ instalado" }
                default {
                    $hint = "veja a mensagem acima; se for 'debug port not responding', tire a TV da tomada por 30 s e rode de novo com -SkipServer"
                    Add-Result "TV $name" $false $hint
                }
            }
        }
    }
}

# 3. Fire TV: reabre o app para carregar a versão nova do servidor
if ($FireTv) {
    Write-Host "`n== Fire TV ($FireTv) ==" -ForegroundColor Cyan
    if (Get-Command adb -ErrorAction SilentlyContinue) {
        adb connect "${FireTv}:5555" | Out-Null
        adb -s "${FireTv}:5555" shell am force-stop br.freitas.plus
        adb -s "${FireTv}:5555" shell monkey -p br.freitas.plus -c android.intent.category.LEANBACK_LAUNCHER 1 | Out-Null
        Add-Result "Fire TV" ($LASTEXITCODE -eq 0) "app reaberto com a versão nova"
    } else {
        Add-Result "Fire TV" $false "adb não instalado: feche e abra o app no Fire TV"
    }
}

Write-Host "`n== Resumo ==" -ForegroundColor Cyan
$results | Format-Table -AutoSize
Write-Host "Celulares: feche o app por completo e abra de novo."
if ($results | Where-Object { $_.Resultado -ne "OK" }) { exit 1 }
