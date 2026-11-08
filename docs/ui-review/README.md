# Desktop UI visual review

Self-review on November 8, 2026, comparing the supplied reference and the user's subsequent layout changes with the rendered workspace below. The footage is the project's saved Dune trailer.

![Desktop canvas at 1440 x 900](desktop-canvas.png)

## Review

| Area | Result | Score / 10 |
| --- | --- | --- |
| Composition | Rounded full-canvas video; neutral navigation at top-left; separate scene, characters, and dialogue cards at top-right | 9 |
| Shapes and palette | Black canvas and timeline, neutral cards, pale-yellow accent, Poppins typography, consistent rounded surfaces | 8.5 |
| Timeline and search | Readable scrollable thumbnails outside the video border; centered controls above; animated filtering and highlighted evidence | 8.5 |
| Usability | Matching frame/video presentation, shared search, hover/focus evidence cards, left-side analytics with internal scrolling | 8 |
| Maintenance | Documented design guidelines; shared type/color/spacing/radius tokens; separate feature components | 8.5 |

Overall self-review: **8.5/10**. This is a subjective review, not an independent user study. Icon-only tools require discovery via tooltips, and long scene descriptions still require hovering or focus to inspect.

The timeline intentionally scrolls rather than squeezing hundreds of scenes across one row. It sits completely outside the rounded video frame, along the bottom of the screen. Player controls remain centered over the footage above it. There is no separate dot row or duplicate evidence panel.

## Verification

- Production TypeScript/Vite build passed.
- 28 frontend behavior tests and 12 Python server tests passed.
- Desktop checks passed at 1280x720, 1440x900, and 1920x1080: no page overflow, the timeline stays below the video border, and the final scene remains reachable by scrolling.
- A 700-scene fixture passed fixed-size scrolling, last-scene access, object search/highlighting, and animated filtering/restoration.
- Browser checks verified one frame toggle with face boxes, top-right avatar placement, separate default context cards, hover-only detail cards, highlighted dialogue/object matches, search recovery, and real saved processing/cost data.
- Project menus preserve canvas geometry. No uncaught browser page errors occurred in the checked flows.

Diagnostics distinguish recorded stage durations and cost estimates from the first-to-last result recording span. Per-request latency and queue wait were not saved and are not invented.

The visible timeline is now the playback queue, including its combined clock. The thumbnail timeline is the sole seek control. Real-media checks confirmed three non-contiguous moments play in order without hidden gaps, stop at queue end, and repeat one highlighted scene after double-clicking. Clicking another scene restores ordered playback; Space toggles play/pause without consuming text input.

Latest layout checks confirmed neutral closed navigation, matching video/frame bounds in both fill and fit modes, left-side analytics with internally scrolling coverage at all three desktop sizes, and a stable rounded timeline background outside the video. A 150-character fixture verified last-row access without growing the analytics panel.

The latest screenshot includes Poppins and the neutral palette. Timeline thumbnails have equal vertical inset on a solid black rail aligned with the video border. Context scrollbars remain hidden during scene transitions while expanded content remains scrollable. Scene navigation uses a clapperboard icon. See [design guidelines](../DESIGN_GUIDELINES.md).
