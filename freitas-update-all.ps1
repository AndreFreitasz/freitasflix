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
    if ($Server -like "USUARIO@*") { Add-Result "Servidor" $false "ajuste `$Server no topo do script" } else {
    Write-Host "`n== Servidor ($Server) ==" -ForegroundColor Cyan
    Write-Host "O Jellyfin vai reiniciar. O servidor pode pedir a senha do sudo." -ForegroundColor Yellow
    try {
        ssh -t $Server $UpdateCmd
        Add-Result "Servidor" ($LASTEXITCODE -eq 0) $(if ($LASTEXITCODE -eq 0) { "web, celulares e Fire TV atualizados" } else { "falhou (código $LASTEXITCODE): servidor ligado? senha certa?" })
    } catch { Add-Result "Servidor" $false "não deu para rodar o ssh: $($_.Exception.Message)" }
    }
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
        try { Invoke-WebRequest "$Release/Freitas-Samsung.wgt" -OutFile $wgt -UseBasicParsing -ErrorAction Stop }
        catch {
            foreach ($name in $TVs.Keys) { Add-Result "TV $name" $false "não deu para baixar o .wgt (internet?): $($_.Exception.Message)" }
            $TVs = @{}
        }
        foreach ($name in $TVs.Keys) {
            $ip = $TVs[$name]
            Write-Host "`n-- TV $name ($ip) --"
            try {
                if (-not (Test-Connection $ip -Count 2 -Quiet -ErrorAction Stop)) { Add-Result "TV $name" $false "desligada ou fora da rede; ligue e rode de novo com -SkipServer"; continue }
                $cliArgs = @("install", $wgt, "--tv", $ip, "--yes")
                if ($Replace) { $cliArgs += "--replace" }
                & $Cli @cliArgs
                switch ($LASTEXITCODE) {
                    0 { Add-Result "TV $name" $true "Freitas+ instalado" }
                    default { Add-Result "TV $name" $false "falhou (código $LASTEXITCODE), veja a mensagem acima; 'debug port not responding': tire da tomada 30 s e rode com -SkipServer; 'Already on the TV': rode com -SkipServer -Replace" }
                }
            } catch { Add-Result "TV $name" $false "erro: $($_.Exception.Message)" }
        }
    }
}

# 3. Fire TV: reabre o app para carregar a versão nova do servidor
if ($FireTv) {
    Write-Host "`n== Fire TV ($FireTv) ==" -ForegroundColor Cyan
    if (Get-Command adb -ErrorAction SilentlyContinue) {
        try {
            $c = adb connect "${FireTv}:5555" 2>&1 | Out-String
            if ($c -notmatch "connected") { Add-Result "Fire TV" $false "não conectou (desligado ou Depuração ADB desligada): feche e abra o app no Fire TV" }
            else {
                adb -s "${FireTv}:5555" shell am force-stop br.freitas.plus
                adb -s "${FireTv}:5555" shell monkey -p br.freitas.plus -c android.intent.category.LEANBACK_LAUNCHER 1 | Out-Null
                Add-Result "Fire TV" ($LASTEXITCODE -eq 0) $(if ($LASTEXITCODE -eq 0) { "app reaberto com a versão nova" } else { "não reabriu: feche e abra o app no Fire TV" })
            }
        } catch { Add-Result "Fire TV" $false "erro: $($_.Exception.Message)" }
    } else {
        Add-Result "Fire TV" $false "adb não instalado: feche e abra o app no Fire TV"
    }
}

Write-Host "`n== Resumo ==" -ForegroundColor Cyan
foreach ($r in $results) {
    $color = if ($r.Resultado -eq "OK") { "Green" } else { "Red" }
    Write-Host ("{0,-8} {1,-12} {2}" -f $r.Resultado, $r.Dispositivo, $r.Detalhe) -ForegroundColor $color
}
Write-Host "Celulares: feche o app por completo e abra de novo."
if ($results | Where-Object { $_.Resultado -ne "OK" }) { exit 1 }
