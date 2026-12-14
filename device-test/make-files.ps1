# 폰 시험용 가짜 문서 만들기(내용은 모두 지어낸 것). PC의 한글·워드·엑셀·파워포인트로 만든다.
$ErrorActionPreference = 'Stop'
$out = Join-Path $PSScriptRoot 'files'
New-Item -ItemType Directory -Force $out | Out-Null
$body = @(
  '□ 추진 배경',
  '  ○ 시험용 가상 사업으로, 실제 기관·사업과 관계없는 문서입니다.',
  '  ○ 휴대폰에서 보기·고치기·저장·공유가 잘 되는지 확인하려고 만들었습니다.',
  '□ 추진 내용',
  '  ○ 기간 : 2027. 1. ~ 12.',
  '  ○ 예산 : 120,000천원(도비 80,000, 시비 40,000)',
  '  ○ 내용 : 가상 교육 4회, 가상 행사 2회, 결과보고 1회'
)

# ── 워드(docx) + PDF ──
$w = New-Object -ComObject Word.Application; $w.Visible = $false
try {
  $d = $w.Documents.Add()
  $s = $w.Selection
  $s.Font.Name = '맑은 고딕'; $s.Font.Size = 16; $s.Font.Bold = 1; $s.TypeText('2027년 가상 사업 추진계획(시험용)'); $s.TypeParagraph()
  $s.Font.Size = 11; $s.Font.Bold = 0
  for ($k = 0; $k -lt 3; $k++) { foreach ($line in $body) { $s.TypeText($line); $s.TypeParagraph() } }
  $s.Font.Bold = 1; $s.TypeText('굵은 글씨 문장입니다. '); $s.Font.Bold = 0; $s.TypeText('보통 글씨 문장입니다.'); $s.TypeParagraph()
  $t = $d.Tables.Add($s.Range, 4, 3); $t.Borders.Enable = 1
  $vals = @('구분','예산(천원)','비고','교육','40,000','4회','행사','60,000','2회','보고','20,000','1회')
  for ($i = 0; $i -lt 12; $i++) { $t.Cell([math]::Floor($i / 3) + 1, ($i % 3) + 1).Range.Text = $vals[$i] }
  $s.EndKey(6) | Out-Null; $s.TypeParagraph()
  for ($k = 0; $k -lt 6; $k++) { foreach ($line in $body) { $s.TypeText($line); $s.TypeParagraph() } }
  $d.SaveAs2((Join-Path $out '시험_계획.docx'), 16)
  $d.SaveAs2((Join-Path $out '시험_계획.pdf'), 17)
  $d.Close(0)
} finally { $w.Quit() }

# ── 엑셀(xlsx): 시트 2개·수식·메모·병합·숫자 서식 ──
$x = New-Object -ComObject Excel.Application; $x.Visible = $false; $x.DisplayAlerts = $false
try {
  $b = $x.Workbooks.Add(); $ws = $b.Worksheets.Item(1); $ws.Name = '예산'
  $ws.Range('A1').Value2 = '2027년 가상 예산(시험용)'; $ws.Range('A1:D1').Merge(); $ws.Range('A1').Font.Bold = $true
  $ws.Range('A2').Value2 = '구분'; $ws.Range('B2').Value2 = '도비'; $ws.Range('C2').Value2 = '시비'; $ws.Range('D2').Value2 = '합계'
  $rows = @(@('교육', 30000, 10000), @('행사', 40000, 20000), @('보고', 10000, 10000))
  for ($i = 0; $i -lt 3; $i++) { $r = $i + 3; $ws.Range("A$r").Value2 = $rows[$i][0]; $ws.Range("B$r").Value2 = [double]$rows[$i][1]; $ws.Range("C$r").Value2 = [double]$rows[$i][2]; $ws.Range("D$r").Formula = "=B$r+C$r" }
  $ws.Range('A6').Value2 = '계'; $ws.Range('B6').Formula = '=SUM(B3:B5)'; $ws.Range('C6').Formula = '=SUM(C3:C5)'; $ws.Range('D6').Formula = '=SUM(D3:D5)'
  $ws.Range('B3:D6').NumberFormat = '#,##0'
  $ws.Range('A2:D6').Borders.LineStyle = 1
  [void]$ws.Range('B3').AddComment('시험용 메모')
  $ws2 = $b.Worksheets.Add([Type]::Missing, $ws); $ws2.Name = '일정'
  $ws2.Range('A1').Value2 = '월'; $ws2.Range('B1').Value2 = '할 일'
  for ($m = 1; $m -le 12; $m++) { $r = $m + 1; $ws2.Range("A$r").Value2 = "$m월"; $ws2.Range("B$r").Value2 = "가상 할 일 $m" }
  $b.SaveAs((Join-Path $out '시험_예산.xlsx'), 51); $b.Close($false)
} finally { $x.Quit() }

# ── 파워포인트(pptx): 제목·글머리·표 ──
$p = New-Object -ComObject PowerPoint.Application
try {
  $pr = $p.Presentations.Add(0)
  $s1 = $pr.Slides.Add(1, 1); $s1.Shapes.Item(1).TextFrame.TextRange.Text = '가상 사업 보고(시험용)'; $s1.Shapes.Item(2).TextFrame.TextRange.Text = '2027. 1.'
  $s2 = $pr.Slides.Add(2, 2); $s2.Shapes.Item(1).TextFrame.TextRange.Text = '추진 내용'; $s2.Shapes.Item(2).TextFrame.TextRange.Text = "가상 교육 4회`r가상 행사 2회`r결과보고 1회"
  $s3 = $pr.Slides.Add(3, 11); $s3.Shapes.Item(1).TextFrame.TextRange.Text = '예산'
  $tb = $s3.Shapes.AddTable(4, 3, 60, 140, 600, 200).Table
  $vals = @('구분','예산(천원)','비고','교육','40,000','4회','행사','60,000','2회','보고','20,000','1회')
  for ($i = 0; $i -lt 12; $i++) { $tb.Cell([math]::Floor($i / 3) + 1, ($i % 3) + 1).Shape.TextFrame.TextRange.Text = $vals[$i] }
  $pr.SaveAs((Join-Path $out '시험_발표.pptx'), 24); $pr.Close()
} finally { $p.Quit() }

# ── 한글(hwp·hwpx): 본문 + 표 ──
$h = New-Object -ComObject HWPFrame.HwpObject
try {
  [void]$h.RegisterModule('FilePathCheckDLL', 'FilePathCheckerModule')
  $ins = { param($t) $a = $h.HParameterSet.HInsertText; $h.HAction.GetDefault('InsertText', $a.HSet); $a.Text = $t; $h.HAction.Execute('InsertText', $a.HSet) | Out-Null }
  & $ins '2027년 가상 사업 추진계획(시험용)'; $h.HAction.Run('BreakPara') | Out-Null
  for ($k = 0; $k -lt 2; $k++) { foreach ($line in $body) { & $ins $line; $h.HAction.Run('BreakPara') | Out-Null } }
  $tc = $h.HParameterSet.HTableCreation; $h.HAction.GetDefault('TableCreate', $tc.HSet); $tc.Rows = 4; $tc.Cols = 3; $tc.WidthType = 2; $tc.HeightType = 0
  $h.HAction.Execute('TableCreate', $tc.HSet) | Out-Null
  $vals = @('구분','예산(천원)','비고','교육','40,000','4회','행사','60,000','2회','보고','20,000','1회')
  for ($i = 0; $i -lt 12; $i++) { & $ins $vals[$i]; if ($i -lt 11) { $h.HAction.Run('TableRightCell') | Out-Null } }
  $h.HAction.Run('Cancel') | Out-Null; $h.HAction.Run('MoveDocEnd') | Out-Null; $h.HAction.Run('BreakPara') | Out-Null
  for ($k = 0; $k -lt 6; $k++) { foreach ($line in $body) { & $ins $line; $h.HAction.Run('BreakPara') | Out-Null } }
  [void]$h.SaveAs((Join-Path $out '시험_보고.hwp'), 'HWP', '')
  [void]$h.SaveAs((Join-Path $out '시험_보고.hwpx'), 'HWPX', '')
  $h.Clear(1)
} finally { $h.Quit() }
Get-ChildItem $out | Select-Object Name, Length | Format-Table -AutoSize | Out-String
