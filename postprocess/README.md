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

The reference-inspired workspace sits on a black background with one rounded dark shell, tuned primarily for 1920x1080 screens. Navigation occupies the top-left and an animated project menu is centered at the top. The project pill expands downward as one continuous rounded surface, showing project titles only. It closes on outside click, focus leaving the picker, or Escape. The adjacent + matches its collapsed height. Edit appears inside it for the current project; Enter saves and Escape cancels. Names persist on the server separately from pipeline manifests. The adjacent + opens the native file browser. Uploads stream to disk, accept videos up to 4 GB, and reuse the pipeline SHA-256 IDs so adding an existing video preserves its analysis. Errors appear beside the project control without replacing the current video.

Each project gets an automatic accent from Color Thief (`colorthief`), with no manual color picker. Twenty distinct saved frames nearest evenly spaced source-time positions are sampled when available. Projects with fewer saved frames use twenty evenly spaced captures from a separate paused decoder; the visible player is never played or sought for extraction. If the source cannot decode, available saved frames provide a fallback. Small canvases crop black borders before OKLCH palette extraction. Near-black, near-white, and neutral colors are excluded from hue selection; recurring hue families outrank a saturated object from one shot. The winning hue is brightened for the dark canvas, with a contrasting button foreground. Monochrome footage receives a neutral accent.

Complete accents are stored in project metadata separately from pipeline manifests, with a local cache if persistence is unavailable. Cache keys include the sampling version and selected source frames; source changes invalidate the cache. Renaming and concurrent accent updates preserve both fields. Switching projects cancels old extraction and restores the target project's color, with a short color transition. Sampling failures retain a usable fallback and incomplete attempts can retry later. Search, playback position, filtering, and scene changes do not recompute the accent. Play controls, timeline markers, search highlights/focus, selected tools, and character rings share the same accent and its translucent variants.

New uploads are immediately playable and remain in the project menu after refresh. Adding a video starts the existing preprocessing CLI, followed by immediate frame analysis using the server's configured API key and processing settings. Install the [processing dependencies](../README.md#preprocessing-setup) first. Browsing existing projects makes no provider requests.

During upload, the project pill becomes a status bar with measured byte progress. It then follows scene detection, frame extraction, character matching, audio preparation, transcription, and scene analysis. Voice progress measures transcribed source seconds; frame and analysis progress count real saved/completed frames. Stages without measurable totals show an indeterminate activity animation. The dropdown stays a compact project list, without a checklist or explanatory block above it. On completion, a brief Ready state returns to the project title, and context loads automatically.

One background worker processes uploads in order; a per-project lock prevents duplicate runs. Status persists locally in `ingestion.json`, and private CLI output stays in `ingestion.log`. Failed, interrupted, or partial jobs offer Resume processing in the expanded pill, reusing existing pipeline checkpoints. A completed analysis is reused without new requests. Status polling reconnects after temporary network failures and stops when work finishes. Until analysis is ready, the project retains its original-video timeline. Import and processing messages stay in the project control; no placeholder context card overlays the video.

Uploads saved by an older server without a job keep their project title in the pill, with Start processing to the right of their title in the dropdown. Interrupted and failed projects have Resume processing in the same row. Clicking starts that project, closes the dropdown on success, and changes the pill to live progress; pending requests disable duplicate starts. An older server that lacks the processing endpoint produces a restart instruction rather than silently leaving the video waiting.

The rounded video canvas keeps its size as tools open. A stack aligned to the top-right edge contains separate scene, characters, and dialogue cards with generous rounding, light body text, translucent blurred surfaces, and subtle borders. Characters use image-only circular avatars. Hover or focus the stack to reveal individual objects, actions, setting, visible text, limitations, and raw-data cards plus character descriptions. Default cards stay in place as details expand below them. Pin details to keep them open outside hover, including while scenes change. Cards animate on scene changes; empty sections are not rendered.

The bottom toolbar keeps search centered, with the play/pause button replacing the search icon inside its leading edge. Playback time sits at the far left; audio and the saved-frame toggle sit at the far right. There is no separate transport pill or time display inside search. Saved-frame mode always shows face boxes and pauses playback. Autoplay is attempted once when a newly loaded video is ready; closing analytics or saved-frame mode never restarts playback. Manual pauses, tab hiding, empty filter results, and interrupted play requests require an explicit Play to resume. Pressing Play while viewing a saved frame switches to video and starts it. Its image size, fit/cover scaling, and crop match the video; face-box geometry follows that same presentation. Video and frames fill the rounded canvas with cover scaling and the same gentle 1.06 zoom, including in full-workspace fullscreen. Old saved fit preferences are ignored. Face boxes use original image coordinates, and character clicks filter appearances. They represent saved-frame detections, not live video tracking.

The thumbnail timeline sits inside the video near its bottom edge on a translucent blurred track. Thumbnails are 128x46px image-only pills and scroll to support hundreds of scenes. Search preserves frame images; no summary, scene name, or timestamp overlays obscure them. Matching thumbnails load eagerly. Scene names and times remain available as accessible labels and hover titles. Click to select or drag across thumbnails to scrub. The current scene follows playback. Adjacent source scenes play continuously without seeking at their shared boundary. Playback always follows the visible timeline: filtering to three scenes plays only those three in order, skipping excluded source intervals and stopping at the final visible scene. The player time counter represents their combined duration rather than the original video span. There is no duplicate seek slider. Empty timelines pause and disable playback. There are no bottom dots or time capsules.

Double-click a timeline thumbnail to pin it for looping; its project-colored outline and Loop badge remain visible. Play or Space repeats only that scene until another scene is selected. A single click on another timeline or scene-grid thumbnail clears the pin and restores normal ordered playback. A loop also clears if filtering removes its scene. Space toggles play/pause without intercepting spaces typed into search or other editable controls; replay after the queue ends starts at its first scene.

The playhead reads the video clock on every display frame and moves with a transform, independently of React state and the slower native `timeupdate` events. Its small animation loop stops while paused, buffering, or seeking and resumes with playback. Seeks and scene loops snap to the actual media position; thumbnail resizing updates the pixel scale. Scene changes, filtering, and project switches clean up the previous marker's animation and event listeners.

Timeline thumbnails display saved scene frames without character avatars. Character portraits in the context cards and the sidebar character filter remain available for finding scenes with a specific person. Character filters combine with text search and share the filtered playback queue and scene browser.

Search is centered below the video (`/` focuses it). Literal, case-insensitive matching searches only saved evidence content, not serialized JSON keys. The timeline and scene grid share all search, category, and character filters. Matching scenes animate in and out; text matches are highlighted in the scene card and its hover details. Timeline thumbnails remain images during search. Clearing search restores scenes. Reduced-motion preferences remove filter animations.

Words in scene summaries, dialogue, and descriptive context cards are search targets. Hover or keyboard-focus a word to keep it fully visible while other context words fade to 28% opacity; leaving restores the text. Clicking or activating a word fills the shared search field and filters the same timeline, preserving character filters. The reusable `ContextWords` component preserves punctuation, Unicode words, and phrase highlighting without introducing layout shifts. Raw JSON remains ordinary inspectable text.

The scenes tool opens a three-column grid of rounded frame-only thumbnails beside its button, retaining category and character filters. The scene grid and timeline use the same thumbnail component: 128:46 proportions, cover crop, no extra zoom, identical rounded edges, and eager loading during search. Scene names and times remain accessible labels. The panel has no title, close button, scene descriptions, or footer text; its navigation button or Escape closes it. Scrolling never seeks. Scene, character-menu, project-menu, and analytics scroll areas hide scrollbars while retaining wheel, touch, and keyboard scrolling. The character menu has no heading. The former separate evidence tool and panel are removed; evidence belongs to the top-right card.

The character tool opens a portrait web instead of a list. Its largest central avatar is the most frequent known character; other avatars scale with scene frequency and cluster by shared scenes and nearby appearances (within 12 seconds), without connecting lines. Counts deduplicate an identity within each scene. The header shows the number of known identities and unidentified saved appearances; unassigned detections are not assumed to be the same person across scenes. Click an avatar to filter its scenes, click again to clear, or use the header counts to show all characters or unidentified appearances. Portraits share registered-image, saved-face-crop, and placeholder fallbacks with context cards. Opening uses a staggered spring from the center, and the cluster responds subtly to the pointer. Reduced-motion preferences disable these movements. Larger casts scroll without visible scrollbar chrome and open centered on the leading avatar.

## Diagnostics

The optional analytics overlay opens on the left beside navigation. It contains snapshot statistics, sortable character coverage, and processing measurements instead of the face chart. Character coverage and processing details scroll internally while the overall panel follows content height up to the available space within the video. The analytics close icon is removed; its navigation button or Escape dismisses the panel. It fetches `/api/videos/<video_id>/diagnostics` only when opened. The endpoint exposes selected measurement fields rather than raw manifests or provider records.

Saved measurements include per-stage durations from the preprocessing manifest, estimated cost and token totals from the current analysis snapshot, and recorded attempt metadata. The API recording span measures the first-to-last recorded result, including gaps; actual per-request latency, provider queue wait, and full end-to-end wall time were not recorded. Missing measurements remain unknown rather than appearing as zero. Pricing is the saved estimate, not a new calculation or billing total.

## Structure

```text
postprocess/
  serve.py                     Local assets, video discovery, diagnostics endpoint
  diagnostics.py               Read saved timing/cost fields without exposing records
  ingestion.py                 Background CLI queue, durable status, measured progress
  test_ingestion.py            Queue, resume, progress, and concurrent status checks
  test_postprocess.py          HTTP, byte-range, diagnostics, file-access tests
  ui/
    src/
      App.tsx                  Data, playback selection, shared search/filter state
      index.css                Theme, layout, shared controls, highlights, animation
      components/
        app-sidebar.tsx        Scenes, characters, and analytics navigation
        site-header.tsx        Animated project menu, persistent renaming, video upload
        project-progress.tsx   Activity animation and measured progress fill
        video-player.tsx       Video, floating playback controls, frame mode
        workspace-search.tsx   Centered context search below the video
        scene-timeline.tsx     Scrolling thumbnails and animated filter transitions
        timeline-playhead.tsx  Per-frame media-clock playhead without workspace renders
        scene-browser.tsx      Three-column filtered frame grid
        scene-thumbnail.tsx    Shared timeline and scene-grid frame rendering
        character-web.tsx      Animated, filterable character portrait cluster
        scene-info.tsx         Stable context cards, hover evidence, pinning
        scene-characters.tsx   Portrait crops and animated circular avatars
        highlight.tsx          Safe literal text highlighting
        context-words.tsx      Word hover/focus and shared context-search actions
        processing-diagnostics.tsx  Recorded stage times, usage, and estimated cost
        analysis-overview.tsx  Statistics, diagnostics, and character coverage
        face-frame.tsx         Original-frame detection geometry
        ui/                    Shared shadcn/Radix primitives
      hooks/use-timeline-playback.ts  Queue boundaries, playback, looping, Space
      hooks/use-processing-status.ts  Polling, reconnect, and project-switch cleanup
      lib/upload-video.ts      Upload with measured byte progress
      lib/playback.ts          Source/visible timeline mapping
      lib/                     Saved data, search fields, timing, coordinate helpers
      viewer.test.tsx          Behavioral and regression checks
    dist/                      Generated build, ignored by Git
```

## Validation

```powershell
.\.venv\Scripts\python.exe -m unittest postprocess.test_postprocess postprocess.test_ingestion -v
npm --prefix postprocess/ui test
npm --prefix postprocess/ui run build
```

Browser checks cover 1280x720, 1440x900, and 1920x1080; the timeline must remain inside the video border and search must remain below it at each size. The shell also adapts to smaller viewports without horizontal page overflow. A 700-scene fixture checks fixed-size scrolling, final-scene access, object-search highlighting, and animated filtering/restoration. Frontend tests also cover literal markup-safe highlights, shared filters, frame geometry, portraits, shortcuts, and diagnostics. Server tests check saved measurements, unknown values, private-field exclusion, and path restrictions.

Playback verification additionally uses real media with three non-contiguous half-second scenes: it checks gap skipping, ordered completion, repeated single-scene loops, loop release, Space handling, and thumbnail seeking.

The viewer bundles the locally supplied Lufga Regular and Light font files. Shared CSS tokens control type, black/charcoal surfaces, soft yellow accents, spacing, icons, rounding, and motion. Reduced-motion preferences disable transitions and entrance animations.
