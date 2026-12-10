# Hide cursor and set console encoding
[Console]::CursorVisible = $false
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

# Board dimensions and top HUD offset
$width = 50
$height = 50
$topOffset = 2

# System-style binary score file in the same folder as snake.ps1
$scoreFile = Join-Path $PSScriptRoot "score.dat"
[uint32]$xorMask = 0x5A3C9E21
$currentUser = if ([string]::IsNullOrWhiteSpace($env:USERDOMAIN)) { $env:USERNAME } else { "$env:USERDOMAIN\$env:USERNAME" }

function Unlock-ScoreFile([string]$path) {
    try {
        if (Test-Path -LiteralPath $path) {
            & attrib.exe -H -S -R $path 2>$null | Out-Null
            & icacls.exe $path /remove:d $currentUser 2>$null | Out-Null
            & icacls.exe $path /remove:d $env:USERNAME 2>$null | Out-Null
        }
    } catch {
        # Ignore if permission change is restricted
    }
}

function Lock-ScoreFile([string]$path) {
    try {
        if (Test-Path -LiteralPath $path) {
            # Deny Write (W), Delete (DE), and permission edits (WDAC) for current user
            & icacls.exe $path /deny "${currentUser}:(W,DE,WDAC)" 2>$null | Out-Null
            & attrib.exe +H +S $path 2>$null | Out-Null
        }
    } catch {
        # Ignore if filesystem does not support ACL deny rules
    }
}

function Get-SavedHighScore {
    if (-not (Test-Path -LiteralPath $scoreFile)) {
        return 0
    }
    try {
        Unlock-ScoreFile $scoreFile
        [byte[]]$bytes = [System.IO.File]::ReadAllBytes($scoreFile)
        Lock-ScoreFile $scoreFile

        # Expected layout: 4-byte obfuscated int32 + 1-byte checksum = 5 bytes
        if ($bytes.Length -ne 5) {
            return 0
        }

        [byte]$expectedSum = 0
        for ($i = 0; $i -lt 4; $i++) {
            $expectedSum = ([int]$expectedSum + [int]$bytes[$i] + ($i * 17)) -band 0xFF
        }
        if ($bytes[4] -ne $expectedSum) {
            return 0
        }

        [uint32]$encoded = [System.BitConverter]::ToUInt32($bytes, 0)
        [uint32]$decoded = ([uint64]$encoded -bxor [uint64]$xorMask) -band 0xFFFFFFFF
        [byte[]]$plainBytes = [System.BitConverter]::GetBytes($decoded)
        $score = [System.BitConverter]::ToInt32($plainBytes, 0)

        if ($score -lt 0) {
            return 0
        }
        return $score
    } catch {
        return 0
    }
}

function Save-HighScore([int]$value) {
    if ($value -lt 0) { $value = 0 }
    try {
        Unlock-ScoreFile $scoreFile

        [byte[]]$valBytes = [System.BitConverter]::GetBytes([int]$value)
        [uint32]$rawUint  = [System.BitConverter]::ToUInt32($valBytes, 0)
        [uint32]$encoded  = ([uint64]$rawUint -bxor [uint64]$xorMask) -band 0xFFFFFFFF
        [byte[]]$scoreBytes = [System.BitConverter]::GetBytes($encoded)

        [byte]$checksum = 0
        for ($i = 0; $i -lt 4; $i++) {
            $checksum = ([int]$checksum + [int]$scoreBytes[$i] + ($i * 17)) -band 0xFF
        }

        [byte[]]$packet = New-Object byte[] 5
        [Array]::Copy($scoreBytes, 0, $packet, 0, 4)
        $packet[4] = $checksum

        [System.IO.File]::WriteAllBytes($scoreFile, $packet)
        Lock-ScoreFile $scoreFile
    } catch {
        Lock-ScoreFile $scoreFile
    }
}

# Ensure console buffer/window can fit a 50x50 board + top HUD + bottom status
$minCols = ($width * 2) + 6
$minRows = $height + 6
try {
    if ([Console]::BufferWidth -lt $minCols) {
        [Console]::BufferWidth = [Math]::Max([Console]::BufferWidth, $minCols)
    }
    if ([Console]::BufferHeight -lt $minRows) {
        [Console]::BufferHeight = [Math]::Max([Console]::BufferHeight, $minRows)
    }
    if ([Console]::WindowWidth -lt $minCols) {
        [Console]::WindowWidth = [Math]::Min($minCols, [Console]::LargestWindowWidth)
    }
    if ([Console]::WindowHeight -lt $minRows) {
        [Console]::WindowHeight = [Math]::Min($minRows, [Console]::LargestWindowHeight)
    }
} catch {
    # Ignore if host (such as Windows Terminal) manages buffer automatically
}

function Show-StartScreen {
    Clear-Host
    Write-Host ""
    Write-Host "  ========================================" -ForegroundColor Green
    Write-Host "              S N A K E ~ R U N     " -ForegroundColor Yellow
    Write-Host "  ========================================" -ForegroundColor Green
    Write-Host ""
    Write-Host "   Controls:" -ForegroundColor Cyan
    Write-Host "     Arrow Keys or W A S D : Move"
    Write-Host "     P or Spacebar         : Pause (Q to quit, any other key to resume)"
    Write-Host "     Q                     : Quit"
    Write-Host ""
    Write-Host "   Press any key to start (Q to quit)..." -ForegroundColor White

    $key = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
    if ($key.Character -match '^[qQ]$' -or $key.VirtualKeyCode -eq 81) {
        [Console]::CursorVisible = $true
        exit
    }
}

function Draw-Hud([int]$currentScore, [int]$bestScore, [int]$currentDelayMs) {
    $beaten = ($bestScore -gt 0 -and $currentScore -ge $bestScore)
    $scoreColor = if ($beaten) { "Green" } else { "Yellow" }
    $speedMult = [Math]::Round((130.0 / [Math]::Max(1, $currentDelayMs)), 2)

    [Console]::SetCursorPosition(2, 1)
    Write-Host ("Score: {0,-5}  " -f $currentScore) -NoNewline -ForegroundColor $scoreColor
    Write-Host ("High Score: {0,-5}  " -f $bestScore) -NoNewline -ForegroundColor Green
    Write-Host ("Speed: {0:N2}x   " -f $speedMult) -NoNewline -ForegroundColor Cyan
}

function Draw-Border {
    $topBorder = "  +" + ("--" * $width) + "+"
    [Console]::SetCursorPosition(0, $topOffset)
    Write-Host $topBorder -ForegroundColor DarkGray
    for ($y = 0; $y -lt $height; $y++) {
        [Console]::SetCursorPosition(0, $topOffset + 1 + $y)
        Write-Host ("  |" + ("  " * $width) + "|") -ForegroundColor DarkGray
    }
    [Console]::SetCursorPosition(0, $topOffset + 1 + $height)
    Write-Host $topBorder -ForegroundColor DarkGray
}

function Draw-Cell($x, $y, $char, $color) {
    # Offset by +3 X (2 spaces + left border) and +topOffset+1 Y (top HUD + top border)
    [Console]::SetCursorPosition(($x * 2) + 3, $topOffset + 1 + $y)
    Write-Host $char -NoNewline -ForegroundColor $color
}

function Get-NewFood($snake) {
    do {
        $fx = Get-Random -Minimum 0 -Maximum $width
        $fy = Get-Random -Minimum 0 -Maximum $height
        $onSnake = $false
        foreach ($part in $snake) {
            if ($part.X -eq $fx -and $part.Y -eq $fy) {
                $onSnake = $true
                break
            }
        }
    } while ($onSnake)
    return @{ X = $fx; Y = $fy }
}

# Main Application Loop
$highScore = Get-SavedHighScore
Show-StartScreen

while ($true) {
    # Initialize game state
    $snake = New-Object System.Collections.Generic.List[hashtable]
    $snake.Add(@{ X = 10; Y = 10 })
    $snake.Add(@{ X = 9;  Y = 10 })
    $snake.Add(@{ X = 8;  Y = 10 })

    $dirX = 1
    $dirY = 0
    $score = 0
    $delayMs = 130
    $gameOver = $false
    $food = Get-NewFood $snake

    Clear-Host
    Draw-Hud $score $highScore $delayMs
    Draw-Border
    Draw-Cell $food.X $food.Y "()" "Red"
    for ($i = 0; $i -lt $snake.Count; $i++) {
        $symbol = if ($i -eq 0) { "[]" } else { "##" }
        $col = if ($i -eq 0) { "Yellow" } else { "Green" }
        Draw-Cell $snake[$i].X $snake[$i].Y $symbol $col
    }

    $bottomStatusRow = $topOffset + $height + 2

    # Game Loop
    while (-not $gameOver) {
        # Update top HUD
        Draw-Hud $score $highScore $delayMs

        # Non-blocking input read (drain buffer to prevent input lag)
        $nextDirX = $dirX
        $nextDirY = $dirY
        while ([Console]::KeyAvailable) {
            $key = [Console]::ReadKey($true)
            switch ($key.Key) {
                "UpArrow"    { if ($dirY -ne 1)  { $nextDirX = 0;  $nextDirY = -1 } }
                "W"          { if ($dirY -ne 1)  { $nextDirX = 0;  $nextDirY = -1 } }
                "DownArrow"  { if ($dirY -ne -1) { $nextDirX = 0;  $nextDirY = 1  } }
                "S"          { if ($dirY -ne -1) { $nextDirX = 0;  $nextDirY = 1  } }
                "LeftArrow"  { if ($dirX -ne 1)  { $nextDirX = -1; $nextDirY = 0  } }
                "A"          { if ($dirX -ne 1)  { $nextDirX = -1; $nextDirY = 0  } }
                "RightArrow" { if ($dirX -ne -1) { $nextDirX = 1;  $nextDirY = 0  } }
                "D"          { if ($dirX -ne -1) { $nextDirX = 1;  $nextDirY = 0  } }
                { $_ -in @("P", "Spacebar") } {
                    [Console]::SetCursorPosition(2, $bottomStatusRow)
                    Write-Host "[ PAUSED ] - Any key to resume, Q to quit..." -NoNewline -ForegroundColor Yellow
                    $pauseKey = [Console]::ReadKey($true)
                    if ($pauseKey.Key -eq "Q" -or $pauseKey.KeyChar -match '^[qQ]$') {
                        [Console]::SetCursorPosition(2, $bottomStatusRow)
                        Write-Host (" " * 55) -NoNewline
                        [Console]::CursorVisible = $true
                        exit
                    }
                    [Console]::SetCursorPosition(2, $bottomStatusRow)
                    Write-Host (" " * 55) -NoNewline
                }
                "Q"          { [Console]::CursorVisible = $true; exit }
            }
        }
        $dirX = $nextDirX
        $dirY = $nextDirY

        # Calculate new head position with wrap-around borders
        $newHead = @{
            X = ((($snake[0].X + $dirX) % $width) + $width) % $width
            Y = ((($snake[0].Y + $dirY) % $height) + $height) % $height
        }

        # Check self collision
        for ($i = 0; $i -lt $snake.Count - 1; $i++) {
            if ($snake[$i].X -eq $newHead.X -and $snake[$i].Y -eq $newHead.Y) {
                $gameOver = $true
                break
            }
        }
        if ($gameOver) { break }

        # Move snake
        $snake.Insert(0, $newHead)

        # Draw new head and convert old head to body
        Draw-Cell $snake[0].X $snake[0].Y "[]" "Yellow"
        Draw-Cell $snake[1].X $snake[1].Y "##" "Green"

        # Check food collision
        if ($newHead.X -eq $food.X -and $newHead.Y -eq $food.Y) {
            $score += 10
            if ($score -gt $highScore) {
                $highScore = $score
                Save-HighScore $highScore
            }
            # Decrease sleep delay after every food consumed (faster movement)
            if ($delayMs -gt 35) {
                $delayMs = [Math]::Max(35, $delayMs - 5)
            }
            Draw-Hud $score $highScore $delayMs
            $food = Get-NewFood $snake
            Draw-Cell $food.X $food.Y "()" "Red"
        } else {
            # Erase tail if food wasn't eaten
            $tail = $snake[$snake.Count - 1]
            Draw-Cell $tail.X $tail.Y "  " "Black"
            $snake.RemoveAt($snake.Count - 1)
        }

        Start-Sleep -Milliseconds $delayMs
    }

    # Game Over Screen below bottom border
    [Console]::SetCursorPosition(2, $bottomStatusRow)
    Write-Host "GAME OVER! Press any key to Restart (Q to Quit)." -NoNewline -ForegroundColor Red

    Start-Sleep -Milliseconds 400
    while ([Console]::KeyAvailable) {
        $null = [Console]::ReadKey($true)
    }

    $choice = [Console]::ReadKey($true)
    if ($choice.Key -eq "Q" -or $choice.KeyChar -match '^[qQ]$') {
        [Console]::CursorVisible = $true
        exit
    }
}
