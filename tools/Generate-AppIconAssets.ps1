param(
    [string]$AssetsPath = (Join-Path $PSScriptRoot '..\src\NoiraPlayer.App\Assets')
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore
# The same flat paths are displayed by the web client. Keep the SVG to solid
# path fills in a square viewBox so Windows can rasterize it without a browser.
$mark = [xml](Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot '..\src\NoiraPlayer.Web\src\brand.svg'))
$side = [double]($mark.svg.viewBox.Split(' ')[2])
if ($mark.svg.viewBox -ne "0 0 $side $side" -or !$mark.svg.path -or $mark.SelectNodes('//*[@transform]').Count) {
    throw 'Expected untransformed paths in a square brand.svg.'
}

function Save-AppIcon {
    param([string]$Name, [int]$Width, [int]$Height, [int]$MarkSize)
    $visual = [Windows.Media.DrawingVisual]::new()
    $drawing = $visual.RenderOpen()
    try {
        if ($Name -ne 'SplashScreen.png') {
            $drawing.DrawRectangle([Windows.Media.BrushConverter]::new().ConvertFromString('#05070A'),
                $null, [Windows.Rect]::new(0, 0, $Width, $Height))
        }
        $scale = $MarkSize / $side
        $drawing.PushTransform([Windows.Media.MatrixTransform]::new(
            $scale, 0, 0, $scale, ($Width - $MarkSize) / 2, ($Height - $MarkSize) / 2))
        foreach ($path in $mark.svg.path) {
            $brush = [Windows.Media.BrushConverter]::new().ConvertFromString($path.fill)
            $drawing.DrawGeometry($brush, $null, [Windows.Media.Geometry]::Parse($path.d))
        }
        $drawing.Pop()
    }
    finally {
        $drawing.Close()
    }

    $bitmap = [Windows.Media.Imaging.RenderTargetBitmap]::new(
        $Width, $Height, 96, 96, [Windows.Media.PixelFormats]::Pbgra32)
    $bitmap.Render($visual)
    $encoder = [Windows.Media.Imaging.PngBitmapEncoder]::new()
    $encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bitmap))
    $file = [IO.File]::Create((Join-Path (Resolve-Path -LiteralPath $AssetsPath).Path $Name))
    try { $encoder.Save($file) } finally { $file.Dispose() }
}

Save-AppIcon 'StoreLogo.png' 50 50 40
Save-AppIcon 'Square44x44Logo.png' 44 44 36
Save-AppIcon 'Square150x150Logo.png' 150 150 104
Save-AppIcon 'Wide310x150Logo.png' 310 150 104
Save-AppIcon 'SplashScreen.png' 620 300 120
