# PowerShell script to create simple placeholder icons for the extension

Add-Type -AssemblyName System.Drawing

function Create-Icon {
    param(
        [int]$size,
        [string]$outputPath
    )
    
    $bitmap = New-Object System.Drawing.Bitmap($size, $size)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    
    # Fill background with blue
    $blue = [System.Drawing.Color]::FromArgb(52, 152, 219)
    $brush = New-Object System.Drawing.SolidBrush($blue)
    $graphics.FillRectangle($brush, 0, 0, $size, $size)
    
    # Add text "SN" in white
    $white = [System.Drawing.Color]::White
    $textBrush = New-Object System.Drawing.SolidBrush($white)
    $fontSize = [int]($size / 3)
    $font = New-Object System.Drawing.Font("Arial", $fontSize, [System.Drawing.FontStyle]::Bold)
    
    $text = "SN"
    $textSize = $graphics.MeasureString($text, $font)
    $x = ($size - $textSize.Width) / 2
    $y = ($size - $textSize.Height) / 2
    
    $graphics.DrawString($text, $font, $textBrush, $x, $y)
    
    # Save the image
    $bitmap.Save($outputPath, [System.Drawing.Imaging.ImageFormat]::Png)
    
    # Clean up
    $graphics.Dispose()
    $bitmap.Dispose()
    $brush.Dispose()
    $textBrush.Dispose()
    $font.Dispose()
    
    Write-Host "Created: $outputPath"
}

# Get the script directory
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path

# Create icons
Create-Icon -size 16 -outputPath (Join-Path $scriptDir "icon16.png")
Create-Icon -size 48 -outputPath (Join-Path $scriptDir "icon48.png")
Create-Icon -size 128 -outputPath (Join-Path $scriptDir "icon128.png")

Write-Host "`nIcons created successfully!" -ForegroundColor Green
Write-Host "You can now load the extension in Chrome/Edge." -ForegroundColor Green
