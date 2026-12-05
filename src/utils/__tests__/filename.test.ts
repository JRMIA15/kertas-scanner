import { describe, expect, it } from 'vitest';
import { formatDefaultScanTitle, sanitizePdfFilename } from '../filename';

describe('filename utils', () => {
  it('formats default scan title as Scan_YYYYMMDD_HHmm', () => {
    const fixed = new Date(2026, 11, 4, 9, 5); // Dec 4, 2026 09:05
    expect(formatDefaultScanTitle(fixed)).toBe('Scan_20261204_0905');
  });

  it('strips illegal filename characters and ensures .pdf extension', () => {
    expect(sanitizePdfFilename('Kontrak / Sewa: 2026*? "<>|')).toBe('Kontrak Sewa 2026.pdf');
    expect(sanitizePdfFilename('Laporan.PDF')).toBe('Laporan.pdf');
  });

  it('falls back to default scan title when title is empty or only illegal chars', () => {
    const fixed = new Date(2026, 0, 15, 14, 30);
    expect(sanitizePdfFilename('   ', fixed)).toBe('Scan_20260115_1430.pdf');
    expect(sanitizePdfFilename('///:::**?', fixed)).toBe('Scan_20260115_1430.pdf');
  });
});
