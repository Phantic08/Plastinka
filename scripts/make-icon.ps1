param(
    [string]$OutPath = "src\Plastinka.Host\Assets\Plastinka.ico"
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

$dir = Split-Path -Parent $OutPath
if ($dir -and -not (Test-Path $dir)) {
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
}

$sizes = @(16, 24, 32, 48, 64, 128, 256)
$iconBlobs = New-Object System.Collections.Generic.List[byte[]]

function Convert-BitmapToIcoDib([System.Drawing.Bitmap]$bmp) {
    $w = $bmp.Width
    $h = $bmp.Height
    $rect = New-Object System.Drawing.Rectangle(0, 0, $w, $h)
    $data = $bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    try {
        $stride = $data.Stride
        $raw = New-Object byte[] ($stride * $h)
        [System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $raw, 0, $raw.Length)
    } finally {
        $bmp.UnlockBits($data)
    }

    $maskStride = [int]([Math]::Ceiling($w / 32.0) * 4)
    $ms = New-Object System.IO.MemoryStream
    $bw = New-Object System.IO.BinaryWriter($ms)

    # BITMAPINFOHEADER (40 bytes) — height is 2*h (XOR color image + AND 1bpp mask)
    $bw.Write([UInt32]40)
    $bw.Write([Int32]$w)
    $bw.Write([Int32]($h * 2))
    $bw.Write([UInt16]1)
    $bw.Write([UInt16]32)
    $bw.Write([UInt32]0) # BI_RGB
    $bw.Write([UInt32]($w * $h * 4 + $maskStride * $h))
    $bw.Write([Int32]0)
    $bw.Write([Int32]0)
    $bw.Write([UInt32]0)
    $bw.Write([UInt32]0)

    # Bottom-up 32-bit BGRA XOR pixel data
    for ($y = $h - 1; $y -ge 0; $y--) {
        $rowStart = $y * $stride
        $bw.Write($raw, $rowStart, $w * 4)
    }

    # Bottom-up 1-bit AND transparency mask (1 = transparent where alpha == 0)
    $maskRow = New-Object byte[] $maskStride
    for ($y = $h - 1; $y -ge 0; $y--) {
        [Array]::Clear($maskRow, 0, $maskStride)
        $rowStart = $y * $stride
        for ($x = 0; $x -lt $w; $x++) {
            $alpha = $raw[$rowStart + $x * 4 + 3]
            if ($alpha -lt 16) {
                $maskRow[$x -shr 3] = $maskRow[$x -shr 3] -bor (0x80 -shr ($x -band 7))
            }
        }
        $bw.Write($maskRow)
    }

    $bw.Flush()
    $bytes = $ms.ToArray()
    $bw.Dispose()
    $ms.Dispose()
    return $bytes
}

foreach ($sz in $sizes) {
    $bmp = New-Object System.Drawing.Bitmap($sz, $sz, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)

    $pad = [float]($sz * 0.04)
    $d = [float]($sz - $pad * 2)
    $cx = [float]($sz / 2.0)
    $cy = [float]($sz / 2.0)

    # Outer vinyl body
    $rimRect = New-Object System.Drawing.RectangleF($pad, $pad, $d, $d)
    $discPath = New-Object System.Drawing.Drawing2D.GraphicsPath
    $discPath.AddEllipse($rimRect)
    $pgb = New-Object System.Drawing.Drawing2D.PathGradientBrush($discPath)
    $pgb.CenterColor = [System.Drawing.Color]::FromArgb(255, 32, 36, 48)
    $pgb.SurroundColors = @([System.Drawing.Color]::FromArgb(255, 10, 11, 16))
    $g.FillEllipse($pgb, $rimRect)

    # Grooves
    if ($sz -ge 24) {
        foreach ($ratio in @(0.88, 0.79, 0.70, 0.61)) {
            $gd = [float]($d * $ratio)
            $gx = [float]($cx - $gd / 2.0)
            $gy = [float]($cy - $gd / 2.0)
            $penW = [float][Math]::Max(1.0, $sz / 128.0)
            $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(52, 255, 255, 255), $penW)
            $g.DrawEllipse($pen, $gx, $gy, $gd, $gd)
            $pen.Dispose()
        }

        # Anisotropic specular shine across grooves
        $shineBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
            (New-Object System.Drawing.PointF(0, 0)),
            (New-Object System.Drawing.PointF($sz, $sz)),
            [System.Drawing.Color]::FromArgb(50, 255, 255, 255),
            [System.Drawing.Color]::FromArgb(0, 255, 255, 255))
        $g.SetClip($discPath)
        $g.FillPie($shineBrush, $pad, $pad, $d, $d, -58, 44)
        $g.FillPie($shineBrush, $pad, $pad, $d, $d, 122, 44)
        $g.ResetClip()
        $shineBrush.Dispose()
    }

    # Neon warm outer rim accent
    $outerW = [float][Math]::Max(1.25, $sz / 34.0)
    $outerPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(245, 255, 110, 48), $outerW)
    $g.DrawEllipse($outerPen, ($pad + 1), ($pad + 1), ($d - 2), ($d - 2))
    $outerPen.Dispose()

    # Vibrant center vinyl label
    $ld = [float]($d * 0.44)
    $lRect = New-Object System.Drawing.RectangleF(($cx - $ld / 2.0), ($cy - $ld / 2.0), $ld, $ld)
    $labelBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
        (New-Object System.Drawing.PointF($lRect.Left, $lRect.Top)),
        (New-Object System.Drawing.PointF($lRect.Right, $lRect.Bottom)),
        [System.Drawing.Color]::FromArgb(255, 255, 140, 56),
        [System.Drawing.Color]::FromArgb(255, 232, 46, 98))
    $g.FillEllipse($labelBrush, $lRect)
    $labelBrush.Dispose()

    # Thin crisp inner label ring
    if ($sz -ge 24) {
        $ringPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(145, 255, 255, 255), [float][Math]::Max(1.0, $sz / 96.0))
        $g.DrawEllipse($ringPen, $lRect)
        $ringPen.Dispose()
    }

    # Metallic spindle center hole
    $hd = [float][Math]::Max(2.5, $d * 0.12)
    $hBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 14, 15, 22))
    $g.FillEllipse($hBrush, ($cx - $hd / 2.0), ($cy - $hd / 2.0), $hd, $hd)
    $hBrush.Dispose()

    if ($sz -ge 256) {
        # Standard Microsoft ICO spec: 256x256 stored as PNG
        $ms = New-Object System.IO.MemoryStream
        $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        $iconBlobs.Add($ms.ToArray())
        $ms.Dispose()
    } else {
        # Standard Win32 32-bit BGRA DIB + AND mask for razor-sharp Taskbar, Explorer, Alt+Tab & Tray rendering!
        $iconBlobs.Add((Convert-BitmapToIcoDib $bmp))
    }

    $pgb.Dispose()
    $discPath.Dispose()
    $g.Dispose()
    $bmp.Dispose()
}

$fs = [System.IO.File]::Open($OutPath, [System.IO.FileMode]::Create)
$bw = New-Object System.IO.BinaryWriter($fs)
$bw.Write([UInt16]0)
$bw.Write([UInt16]1)
$bw.Write([UInt16]$sizes.Count)

$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
    $s = $sizes[$i]
    $blob = $iconBlobs[$i]
    $dimByte = [byte]0
    if ($s -lt 256) { $dimByte = [byte]$s }
    $bw.Write($dimByte)
    $bw.Write($dimByte)
    $bw.Write([byte]0)
    $bw.Write([byte]0)
    $bw.Write([UInt16]1)
    $bw.Write([UInt16]32)
    $bw.Write([UInt32]$blob.Length)
    $bw.Write([UInt32]$offset)
    $offset += $blob.Length
}
for ($i = 0; $i -lt $iconBlobs.Count; $i++) {
    $bw.Write($iconBlobs[$i])
}
$bw.Close()
$fs.Close()
Write-Output "ICO OK: $OutPath ($((Get-Item $OutPath).Length) bytes)"
