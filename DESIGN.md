# DESIGN.md: Kertas (Personal PDF Scanner)

## Design read and dials
Kertas is a personal, mobile-first web utility replacing CamScanner, built with a Paper and Ink look (ENERGY 1 / RHYTHM 2 / MOTION 1).

## Identity and motif
The app goes by Kertas and uses a Paper and Ink look: warm unbleached stationery surfaces, dark ink type, and a single vermilion stamp accent. Registration corner brackets (`┌ ┐ └ ┘`) tie together the logo mark, empty state frame, camera viewfinder, and 4-corner crop handles.

## Color palette (WCAG AA verified)
### Light mode (default)
- `--bg`: `#F7F4EE` (warm unbleached paper canvas that cuts glare during document review)
- `--surface`: `#FFFFFF` (white sheet surface for document cards and the preview stage)
- `--surface-subtle`: `#EFEAE0` (secondary controls and recessed wells)
- `--ink`: `#181614` (primary ink text, 16.44:1 on `--bg`)
- `--muted`: `#57524B` (secondary metadata text, 7.05:1 on `--bg`, 7.74:1 on `--surface`)
- `--accent`: `#C23B22` (vermilion stamp red for primary Scan and Export actions, 5.33:1 with white text)
- `--accent-text`: `#B8351C` (accent text links and labels on light paper, 5.37:1 on `--bg`)
- `--border-strong`: `#8C857B` (control borders, 3.32:1 UI contrast on `--bg`)
- `--divider`: `#DDD6CA` (hairline sheet dividers)

### Dark mode (`[data-theme="dark"]`)
- `--bg`: `#141311` (warm charcoal darkroom surface)
- `--surface`: `#1E1C19` (elevated card surface)
- `--surface-subtle`: `#282521` (recessed controls)
- `--ink`: `#F3EFE8` (warm paper-white ink, 16.20:1 on `--bg`)
- `--muted`: `#B5AEA4` (secondary metadata, 8.45:1 on `--bg`, 7.73:1 on `--surface`)
- `--accent`: `#C84027` (vermilion stamp button fill, 4.98:1 with white text)
- `--accent-text`: `#F26B52` (accent labels on dark surfaces, 5.67:1 on `--surface`)
- `--border-strong`: `#756F66` (interactive borders, 3.42:1 on `--surface`)
- `--divider`: `#302C27` (hairline dividers)

## Design decisions
Warm paper (`#F7F4EE`) and dark ink (`#181614`) frame scanned white sheets naturally while reserving vermilion (`#C23B22`) strictly for Scan and Export actions. On mobile, the single-column thumb zone anchors the primary action bar inside `100dvh`, expanding to a 2-column grid on tablets and 3 columns on desktop.

For typography, `Plus Jakarta Sans` handles Indonesian UI labels and document titles, while `IBM Plex Mono` (`tabular-nums`) renders page counts, timestamps, and file sizes. Controls stay compact (`44px+` tap targets with `8-12px` gaps) around a roomy document preview stage. Each card in the library shows a real scanned thumbnail, title, page count, and timestamp so you can spot documents visually, paired with custom `2px` square-cap SVG drafting icons that echo physical registration marks.
