# 가상 폰에서 저장해 온 파일(device-out\saved)을 PC의 Excel·Word·한글·PDF로 열어 고친 글자가 들어 있는지 확인
param([string]$dir = (Join-Path $PSScriptRoot '..\_test\device-out\saved'))
$ErrorActionPreference = 'Continue'
$files = Get-ChildItem $dir -File
foreach ($f in $files) {
  $p = $f.FullName
  switch -Regex ($f.Extension) {
    '\.xlsx$' {
      $x = New-Object -ComObject Excel.Application; $x.DisplayAlerts = $false
      try {
        $b = $x.Workbooks.Open($p, 0, $true); $ws = $b.Worksheets.Item('예산')
        $x.Calculate()
        "엑셀 $($f.Name): 열림 · B3=$($ws.Range('B3').Value2) D3=$($ws.Range('D3').Value2)(수식 $($ws.Range('D3').Formula)) D6=$($ws.Range('D6').Value2) A5='$($ws.Range('A5').Text)' 메모=$($ws.Comments.Count)개 시트=$($b.Worksheets.Count)"
        $b.Close($false)
      } catch { "엑셀 $($f.Name): 못 엶 $($_.Exception.Message)" } finally { $x.Quit() }
    }
    '\.docx$' {
      $w = New-Object -ComObject Word.Application
      try {
        $d = $w.Documents.Open($p, $false, $true); $t = $d.Content.Text
        $i = $t.IndexOf('_PHONE_')
        "워드 $($f.Name): 열림 · $($d.ComputeStatistics(2))쪽 · '_PHONE_' $(if ($i -ge 0) { '있음: ' + ($t.Substring([Math]::Max(0, $i - 20), [Math]::Min(45, $t.Length - [Math]::Max(0, $i - 20))) -replace '\s+', ' ') } else { '없음' }) · '폰시험' $(if ($t.Contains('폰시험')) { '있음' } else { '없음' }) · 표 $($d.Tables.Count)개"
        $d.Close(0)
      } catch { "워드 $($f.Name): 못 엶 $($_.Exception.Message)" } finally { $w.Quit() }
    }
    '\.hwpx?$' {
      $h = New-Object -ComObject HWPFrame.HwpObject
      try {
        [void]$h.RegisterModule('FilePathCheckDLL', 'FilePathCheckerModule')
        $fmt = if ($f.Extension -eq '.hwpx') { 'HWPX' } else { 'HWP' }
        if ($h.Open($p, $fmt, 'forceopen:true;suspendpassword:true')) {
          $t = $h.GetTextFile('UNICODE', '')
          "한글 $($f.Name): 열림 · $($h.PageCount)쪽 · '_PHONE_' $(if ($t.Contains('_PHONE_')) { '있음' } else { '없음' }) · '폰시험' $(if ($t.Contains('폰시험')) { '있음' } else { '없음' }) · 앞부분: $(($t.Substring(0, [Math]::Min(50, $t.Length))) -replace '\s+', ' ')"
          $h.Clear(1)
        } else { "한글 $($f.Name): 못 엶" }
      } catch { "한글 $($f.Name): 오류 $($_.Exception.Message)" } finally { $h.Quit() }
    }
    '\.pptx$' {
      $pp = New-Object -ComObject PowerPoint.Application
      try { $pr = $pp.Presentations.Open($f.FullName, $true, $false, $false); "PPT $($f.Name): 열림 · 슬라이드 $($pr.Slides.Count)장"; $pr.Close() }
      catch { "PPT $($f.Name): 못 엶 $($_.Exception.Message)" }
      finally { $pp.Quit(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($pp) }
    }
    '\.pdf$' { $b = [IO.File]::ReadAllBytes($f.FullName); $t = [Text.Encoding]::ASCII.GetString($b); "PDF $($f.Name): $($f.Length)B · 쪽 $(([regex]::Matches($t, '/Type\s*/Page[^s]')).Count) · 암호 $(if ($t -match '/Encrypt') {'있음'} else {'없음'})" }
    default { "기타 $($f.Name) $($f.Length)B" }
  }
}
