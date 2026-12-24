param([string]$WindowHandle, [string]$Points, [string]$AssemblyPath, [switch]$Prepare, [switch]$Worker)

$ErrorActionPreference = "Stop"

if ($Prepare) {
    Add-Type -OutputAssembly $AssemblyPath -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class SettingsHitTest {
    [StructLayout(LayoutKind.Sequential)]
    public struct Point { public int X; public int Y; }
    [StructLayout(LayoutKind.Sequential)]
    public struct Rect { public int Left; public int Top; public int Right; public int Bottom; }
    [DllImport("user32.dll")]
    public static extern bool GetClientRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")]
    public static extern bool ClientToScreen(IntPtr window, ref Point point);
    [DllImport("user32.dll", SetLastError = true)]
    public static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr wParam,
        IntPtr lParam, uint flags, uint timeout, out UIntPtr result);
    public static long HitTest(long handle, double x, double y) {
        var window = new IntPtr(handle);
        Rect rect;
        if (!GetClientRect(window, out rect)) throw new Exception("GetClientRect failed");
        var point = new Point { X = (int)Math.Round(x * (rect.Right - rect.Left)),
            Y = (int)Math.Round(y * (rect.Bottom - rect.Top)) };
        if (!ClientToScreen(window, ref point)) throw new Exception("ClientToScreen failed");
        var position = new IntPtr((point.Y << 16) | (point.X & 0xffff));
        UIntPtr result;
        if (SendMessageTimeout(window, 0x84, IntPtr.Zero, position, 2, 3000, out result) == IntPtr.Zero)
            throw new Exception("WM_NCHITTEST failed");
        return (long)result.ToUInt64();
    }
}
'@
    exit
}

Add-Type -Path $AssemblyPath

function Get-WindowHits([long]$Handle, $HitPoints) {
    foreach ($point in $HitPoints) {
        [SettingsHitTest]::HitTest($Handle, [double]$point.x, [double]$point.y)
    }
}

if ($Worker) {
    while ($null -ne ($line = [Console]::ReadLine())) {
        try {
            $request = ConvertFrom-Json -InputObject $line
            $response = @{hits = @(Get-WindowHits -Handle $request.handle -HitPoints $request.points)}
        } catch {
            $response = @{error = $_.Exception.Message}
        }
        [Console]::WriteLine((ConvertTo-Json -InputObject $response -Compress))
    }
} else {
    $results = @(Get-WindowHits -Handle $WindowHandle -HitPoints ($Points | ConvertFrom-Json))
    ConvertTo-Json -InputObject $results -Compress
}
