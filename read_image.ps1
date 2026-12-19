$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Foundation,ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Foundation,ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.DataWriter,Windows.Foundation,ContentType=WindowsRuntime]
$null = [Windows.Globalization.Language,Windows.Foundation,ContentType=WindowsRuntime]
$bridge = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1'
} | Select-Object -First 1
function Receive-OcrOperation($Operation, [Type]$ResultType) {
    $task = $bridge.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
    return $task.GetAwaiter().GetResult()
}
$language = [Windows.Globalization.Language]::new('zh-Hans-CN')
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($language)
if (-not $engine) { throw 'NO_ZH_OCR' }
$stream = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
$writer = [Windows.Storage.Streams.DataWriter]::new($stream)
$writer.WriteBytes([Convert]::FromBase64String([Console]::In.ReadToEnd()))
$null = Receive-OcrOperation $writer.StoreAsync() ([uint32])
$null = $writer.DetachStream()
$stream.Seek(0)
$decoder = Receive-OcrOperation ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Receive-OcrOperation $decoder.GetSoftwareBitmapAsync() ([Windows.Graphics.Imaging.SoftwareBitmap])
$result = Receive-OcrOperation $engine.RecognizeAsync($bitmap) ([Windows.Media.Ocr.OcrResult])
$items = @(
    foreach ($line in $result.Lines) {
        $words = @($line.Words)
        if ($words.Length -eq 0) { continue }
        $first = $words[0].BoundingRect
        $last = $words[-1].BoundingRect
        $top=$first.Y
        $bottom=$first.Y+$first.Height
        foreach ($word in $words) {
            $rect=$word.BoundingRect
            $top=[Math]::Min([double]$top,[double]$rect.Y)
            $bottom=[Math]::Max([double]$bottom,[double]($rect.Y+$rect.Height))
        }
        [PSCustomObject]@{text=$line.Text; x=$first.X; y=$first.Y; h=$first.Height; end=$last.X+$last.Width; top=$top; bottom=$bottom}
    }
)
ConvertTo-Json -InputObject $items -Depth 3 -Compress
$bitmap.Dispose()
$stream.Dispose()
