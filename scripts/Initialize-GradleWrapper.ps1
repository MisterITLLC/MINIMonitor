# Run from Windows PowerShell. Use -GradleHome to reuse an existing, trusted Gradle 8.13 installation.
# The official distribution is downloaded only when no installation is supplied.
[CmdletBinding()]
param([string]$GradleHome, [string]$JavaHome)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Version = '8.13'
$DistributionHash = '20f1b1176237254a6fc204d8434196fa11a4cfb387567519c61556e8710aed78'
$WrapperHash = '81a82aaea5abcc8ff68b3dfcb58b3c3c429378efd98e7433460610fecd7ae45f'

if ($JavaHome) {
    if (-not (Test-Path (Join-Path $JavaHome 'bin\java.exe'))) { throw 'JavaHome must point to a working JDK.' }
    $env:JAVA_HOME = $JavaHome
} elseif (-not $env:JAVA_HOME) {
    $StudioJdk = Join-Path $env:ProgramFiles 'Android\Android Studio\jbr'
    if (Test-Path (Join-Path $StudioJdk 'bin\java.exe')) { $env:JAVA_HOME = $StudioJdk }
}
if (-not $env:JAVA_HOME -and -not (Get-Command java -ErrorAction SilentlyContinue)) {
    throw 'Java 17 or a compatible Android Studio JDK is required. Set JAVA_HOME or pass -JavaHome.'
}
$TempDir = Join-Path ([System.IO.Path]::GetTempPath()) ('mini-monitor-wrapper-' + [Guid]::NewGuid())
New-Item -ItemType Directory -Path $TempDir | Out-Null
try {
    if (-not $GradleHome) {
        $GradleZip = Join-Path $TempDir "gradle-$Version-bin.zip"
        Write-Host "Downloading official Gradle $Version distribution..."
        Invoke-WebRequest -Uri "https://services.gradle.org/distributions/gradle-$Version-bin.zip" -OutFile $GradleZip -UseBasicParsing
        if ((Get-FileHash -Path $GradleZip -Algorithm SHA256).Hash.ToLowerInvariant() -ne $DistributionHash) {
            throw 'Gradle distribution SHA-256 verification failed. Nothing was installed.'
        }
        Expand-Archive -Path $GradleZip -DestinationPath $TempDir
        $GradleHome = Join-Path $TempDir "gradle-$Version"
    }
    $Gradle = Join-Path $GradleHome 'bin\gradle.bat'
    if (-not (Test-Path $Gradle)) { throw 'GradleHome must contain bin\gradle.bat.' }
    $Gen = Join-Path $TempDir 'wrapper-generator'
    New-Item -ItemType Directory -Path $Gen | Out-Null
    Set-Content -Path (Join-Path $Gen 'settings.gradle') -Value "rootProject.name = 'wrapper-generator'" -Encoding ASCII
    Push-Location $Gen
    try {
        & $Gradle --no-daemon wrapper --gradle-version $Version --distribution-type bin --gradle-distribution-sha256-sum $DistributionHash
        if ($LASTEXITCODE -ne 0) { throw "Gradle wrapper command failed ($LASTEXITCODE)." }
    } finally { Pop-Location }
    $Jar = Join-Path $Gen 'gradle\wrapper\gradle-wrapper.jar'
    if ((Get-FileHash -Path $Jar -Algorithm SHA256).Hash.ToLowerInvariant() -ne $WrapperHash) {
        throw 'The generated JAR is not the published Gradle 8.13 wrapper. Use Gradle 8.13 and try again.'
    }
    $Dest = Join-Path $Root 'gradle\wrapper'
    New-Item -ItemType Directory -Path $Dest -Force | Out-Null
    Copy-Item (Join-Path $Gen 'gradlew') -Destination $Root -Force
    Copy-Item (Join-Path $Gen 'gradlew.bat') -Destination $Root -Force
    Copy-Item $Jar -Destination $Dest -Force
    Copy-Item (Join-Path $Gen 'gradle\wrapper\gradle-wrapper.properties') -Destination $Dest -Force
    Write-Host 'Verified Gradle 8.13 wrapper generated. Open the project in Android Studio.'
} finally {
    Remove-Item -LiteralPath $TempDir -Recurse -Force -ErrorAction SilentlyContinue
}
