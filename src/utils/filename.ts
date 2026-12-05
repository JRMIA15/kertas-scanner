function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatDefaultScanTitle(date: Date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = pad2(date.getMonth() + 1);
  const dd = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const min = pad2(date.getMinutes());
  return `Scan_${yyyy}${mm}${dd}_${hh}${min}`;
}

export function sanitizePdfFilename(title: string, fallbackDate: Date = new Date()): string {
  const withoutIllegal = title
    .replace(/[/\\:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.pdf$/i, '')
    .trim();

  const base = withoutIllegal.length > 0 ? withoutIllegal : formatDefaultScanTitle(fallbackDate);
  return `${base}.pdf`;
}
