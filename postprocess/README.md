# Local video workspace

A desktop canvas for exploring saved video analysis. React, TypeScript, Radix/shadcn controls, and a standard-library Python server. Browsing never starts processing or provider requests.

## Run

From the repository root, with the Python virtual environment created:

```powershell
npm --prefix postprocess/ui ci
npm --prefix postprocess/ui run build
.\.venv\Scripts\python.exe -m postprocess.serve
```

Open <http://127.0.0.1:8000>. Rebuild and refresh after frontend changes; restart Python after server changes. For live UI development, run `npm --prefix postprocess/ui run dev` while Python serves port 8000.

## Workspace

The rounded video canvas keeps its size as tools open. Navigation occupies the top-left and the project selector is centered at the top. A stack at the top-right contains separate rounded scene, characters, and dialogue cards. Characters use image-only circular avatars. Hover or focus the stack to reveal individual objects, actions, setting, visible text, limitations, and raw-data cards plus character descriptions. Default cards stay in place as details expand below them. Pin details to keep them open outside hover, including while scenes change. Cards animate on scene changes; empty sections are not rendered.

Centered player controls use 40px targets, a 44px play button, and a wider search field over the video above the timeline: play/pause, time, audio, one saved-frame toggle, and search. Saved-frame mode always shows face boxes and pauses playback. Its image size, fit/cover scaling, and crop match the video; face-box geometry follows that same presentation. Video and frames fill the rounded canvas with cover scaling and the same 1.18 zoom, including in full-workspace fullscreen. Old saved fit preferences are ignored. Face boxes use original image coordinates, and character clicks filter appearances. They represent saved-frame detections, not live video tracking.

The thumbnail timeline sits at the bottom of the screen outside the video's rounded border. Thumbnails are 160x72px with 10px timestamps and scene labels, and scroll to support hundreds of scenes. Click to select or drag across thumbnails to scrub. The current scene follows playback. Adjacent source scenes play continuously without seeking at their shared boundary. Playback always follows the visible timeline: filtering to three scenes plays only those three in order, skipping excluded source intervals and stopping at the final visible scene. The player time counter represents their combined duration rather than the original video span. There is no duplicate seek slider. Empty timelines pause and disable playback. There are no bottom dots or time capsules.

Double-click a timeline thumbnail to pin it for looping; its yellow outline and Loop badge remain visible. Play or Space repeats only that scene until another scene is selected. A single click on another thumbnail or scene row clears the pin and restores normal ordered playback. A loop also clears if filtering removes its scene. Space toggles play/pause without intercepting spaces typed into search or other editable controls; replay after the queue ends starts at its first scene.

Search is in the player (`/` focuses it). Literal, case-insensitive matching searches only saved evidence content, not serialized JSON keys. The timeline and scene list share all search, category, and character filters. Matching scenes animate in and out; text matches are highlighted in the scene card, its hover details, scene rows, and timeline excerpts. Clearing search restores scenes. Reduced-motion preferences remove filter animations.

The scenes tool opens a compact list beside its button, with category filters and no duplicate search bar or explanatory headings. Scrolling never seeks. The former separate evidence tool and panel are removed; evidence belongs to the top-right card.

## Diagnostics

The optional analytics overlay opens on the left beside navigation. It contains snapshot statistics, sortable character coverage, and processing measurements instead of the face chart. Character coverage and processing details scroll internally while the overall panel follows content height up to the available space within the video. It fetches `/api/videos/<video_id>/diagnostics` only when opened. The endpoint exposes selected measurement fields rather than raw manifests or provider records.

Saved measurements include per-stage durations from the preprocessing manifest, estimated cost and token totals from the current analysis snapshot, and recorded attempt metadata. The API recording span measures the first-to-last recorded result, including gaps; actual per-request latency, provider queue wait, and full end-to-end wall time were not recorded. Missing measurements remain unknown rather than appearing as zero. Pricing is the saved estimate, not a new calculation or billing total.

## Structure

```text
postprocess/
  serve.py                     Local assets, video discovery, diagnostics endpoint
  diagnostics.py               Read saved timing/cost fields without exposing records
  test_postprocess.py          HTTP, byte-range, diagnostics, file-access tests
  ui/
    src/
      App.tsx                  Data, playback selection, shared search/filter state
      index.css                Theme, layout, shared controls, highlights, animation
      components/
        app-sidebar.tsx        Scenes, characters, and analytics navigation
        site-header.tsx        Centered project selector
        video-player.tsx       Video, centered controls, frame mode, player search
        scene-timeline.tsx     Scrolling thumbnails and animated filter transitions
        scene-browser.tsx      Compact filtered scene list
        scene-info.tsx         Stable context cards, hover evidence, pinning
        scene-characters.tsx   Portrait crops and animated circular avatars
        highlight.tsx          Safe literal text highlighting
        processing-diagnostics.tsx  Recorded stage times, usage, and estimated cost
        analysis-overview.tsx  Statistics, diagnostics, and character coverage
        face-frame.tsx         Original-frame detection geometry
        ui/                    Shared shadcn/Radix primitives
      hooks/use-timeline-playback.ts  Queue boundaries, playback, looping, Space
      lib/playback.ts          Source/visible timeline mapping
      lib/                     Saved data, search fields, timing, coordinate helpers
      viewer.test.tsx          Behavioral and regression checks
    dist/                      Generated build, ignored by Git
```

## Validation

```powershell
.\.venv\Scripts\python.exe -m unittest postprocess.test_postprocess -v
npm --prefix postprocess/ui test
npm --prefix postprocess/ui run build
```

Browser checks cover 1280x720, 1440x900, and 1920x1080; the timeline must sit below the video border at each size. A 700-scene fixture checks fixed-size scrolling, final-scene access, object-search highlighting, and animated filtering/restoration. Frontend tests also cover literal markup-safe highlights, shared filters, frame geometry, portraits, shortcuts, and diagnostics. Server tests check saved measurements, unknown values, private-field exclusion, and path restrictions.

Playback verification additionally uses real media with three non-contiguous half-second scenes: it checks gap skipping, ordered completion, repeated single-scene loops, loop release, Space handling, and thumbnail seeking.

The viewer uses bundled Poppins fonts and shared CSS tokens for type, neutral surfaces, spacing, icons, and rounding.
