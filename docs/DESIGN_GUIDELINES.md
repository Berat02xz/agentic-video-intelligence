# Video Context design guidelines

The desktop viewer is a video canvas with compact floating tools and context cards. Footage stays dominant. Shared visual rules live in `postprocess/ui/src/index.css`; feature components use those tokens instead of introducing new palettes or type scales.

## Typography

Use **Poppins** everywhere, including controls, menus, time counters, data tables, and raw evidence. The 400, 500, and 600 Latin font weights are bundled locally, so the viewer does not depend on a font CDN. Use tabular numerals for time, counts, and costs.

| Role | CSS token | Size |
| --- | --- | --- |
| Timeline timestamp | `--type-micro` | 8px |
| Metadata, captions | `--type-caption` | 10px |
| Body, compact controls | `--type-body` | 12px |
| Section labels | `--type-label` | 13px |
| Panel heading | `--type-heading` | 18px |
| KPI | `--type-metric` | 26px |

Regular weight is 400; labels and headings use 500; emphasis uses 600. Body line height is 1.6. Do not add extra font families or arbitrary font sizes in feature components. Timestamp text is the sole intentionally tiny label.

## Color and surfaces

| Purpose | Token | Default dark value |
| --- | --- | --- |
| Page canvas | `--canvas` | `#000` |
| Timeline rail and overlays | `--timeline-background` | `#000` |
| Card | `--card` | `#1c1c1c` |
| Floating card | `--overlay-background` | `#1b1b1be8` |
| Floating controls | `--overlay-control` | `#202020e6` |
| Primary text | `--foreground` | `#f1f1f1` |
| Muted text | `--muted-foreground` | `#aaa` |
| Borders | `--border` | `#343434` |
| Selection, play, focus, match | `--primary` | `#e9ed87` |

Use neutral black and gray surfaces. Reserve pale yellow for meaningful active states, playback, focus, and highlighted search matches. Closed navigation tools remain neutral. Status/error colors retain their semantic purpose. The timeline uses solid black surfaces, with no gradient or colored tint. The light preference uses the same type, spacing, and geometry with neutral light surface tokens.

## Spacing, rounding, and icons

Use the 4/8/12/16/24px spacing tokens `--space-1` through `--space-5`. Small tags use `--radius-detail` (6px), rows and thumbnails use `--radius-item` (12px), menus use `--radius-menu` (16px), and cards/panels use `--radius-card` (20px). Circular tools, avatars, timeline thumbnails, and pill controls use `--radius-control` (999px) or 50% for equal-sided circles. The video uses `--radius-shell` (42-58px).

Use Lucide outline icons with consistent stroke weight: 14px for compact card/control icons, 16px for navigation. Scene navigation uses a clapperboard. Icon-only controls need an accessible label and tooltip; only an active tool receives the primary color.

## Composition and interaction

- Navigation stays at the top-left. Projects stay centered at the top.
- Scene, characters, and dialogue occupy separate cards at the top-right. Omit empty categories; hover or keyboard focus reveals additional evidence cards.
- Context cards animate between scenes using opacity and a small translation. Hide context scrollbars, including during animation; preserve wheel, trackpad, and keyboard scrolling. Respect reduced-motion preferences.
- Keep the timeline outside the video at the bottom. Align its outer edges to the video's inner border. Center fixed-size thumbnails vertically within the 80px rail, with equal space above and below; scroll horizontally for long videos.
- Player controls float centered over the video above that timeline. The thumbnail timeline is the sole seek surface.
- Tool panels open beside left navigation. Analytics stays fixed in size; character coverage and diagnostics scroll internally.
- Saved frames and face boxes share the video's fill/fit transform, avoiding composition jumps when toggled.

## Implementation and review

Use existing React components and semantic CSS tokens. Put shared appearance in `index.css`; use feature components for behavior and content. Avoid local color, radius, and font overrides that bypass the scale. Keep the source video mounted while tools change.

Review the rendered UI at 1280x720, 1440x900, and 1920x1080. Check balanced timeline padding, black timeline surfaces, loaded Poppins fonts, overflow during card transitions, keyboard focus, scroll access, search filtering, and the frame toggle. Update the visual review screenshot when composition changes.
