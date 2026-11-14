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

The reference-inspired workspace sits on a black background with one rounded dark shell, tuned primarily for 1920x1080 screens. Navigation occupies the top-left. A small project tab extends above the centered search capsule and expands upward into the project list. It closes on outside click, focus leaving the picker, or Escape. Edit appears inside it for the current project; Enter saves and Escape cancels. Names persist on the server separately from pipeline manifests. Add a project appears inside the expanded picker and opens the native file browser. Uploads stream to disk, accept videos up to 4 GB, and reuse the pipeline SHA-256 IDs so adding an existing video preserves its analysis. Errors appear beside the project control without replacing the current video.

Each project gets an automatic accent from Color Thief (`colorthief`), with no manual color picker. Twenty distinct saved frames nearest evenly spaced source-time positions are sampled when available. Projects with fewer saved frames use twenty evenly spaced captures from a separate paused decoder; the visible player is never played or sought for extraction. If the source cannot decode, available saved frames provide a fallback. Small canvases crop black borders before OKLCH palette extraction. Near-black, near-white, and neutral colors are excluded from hue selection; recurring hue families outrank a saturated object from one shot. The winning hue is brightened for the dark canvas, with a contrasting button foreground. Monochrome footage receives a neutral accent.

Complete accents are stored in project metadata separately from pipeline manifests, with a local cache if persistence is unavailable. Cache keys include the sampling version and selected source frames; source changes invalidate the cache. Renaming and concurrent accent updates preserve both fields. Switching projects cancels old extraction and restores the target project's color, with a short color transition. Sampling failures retain a usable fallback and incomplete attempts can retry later. Search, playback position, filtering, and scene changes do not recompute the accent. Play controls, timeline markers, search highlights/focus, selected tools, and character rings share the same accent and its translucent variants.

New uploads are immediately playable and remain in the project menu after refresh. Adding a video only saves it. Each next stage requires a separate click beside the project title: Detect scenes, Transcribe audio, Build face bank, then Send to API. Install the [processing dependencies](../README.md#preprocessing-setup) for local stages; only Send to API requires a configured API key and makes provider requests. Browsing existing projects makes no provider requests.

During upload, the search capsule becomes a status bar with measured byte progress, replacing Play with a transparent thinking orb and activating its border beam. Search is unavailable during processing and its query is preserved. After each explicit stage click the same capsule shows that stage: scene detection/frame extraction, audio preparation/transcription, face-bank construction, or API analysis. Scene detection shows its detected-scene count beside the decoded-frame percentage; voice progress measures transcribed source seconds and shows the saved segment count, and extraction/face/API progress counts completed frames. Stages without measurable totals show an indeterminate activity animation. The dropdown stays a compact project list, without a checklist or explanatory block above it. Each stage returns immediately to search and waits for the next explicit action in the picker; playback remains paused after processing. Context loads automatically once API analysis completes.

One background worker executes explicitly selected stages in order; a per-project lock prevents duplicate runs. Status persists locally in `ingestion.json`, and private CLI output stays in `ingestion.log`. Failed, interrupted, or partial jobs offer the unfinished stage action beside the title, reusing existing pipeline checkpoints. Requests name their selected stage; premature API requests are rejected, and repeating a completed stage request cannot advance the workflow. A completed analysis is reused without new requests. Status polling reconnects after temporary network failures and stops when work finishes. Until the scene stage finishes, no placeholder timeline or playback controls are rendered. The whole search/project dock is centered over a muted, blurred autoplay backdrop, showing disabled search while waiting or live progress during processing. Once local frames are ready, the dock animates to the lower edge of the video and the actual timeline appears in the black shelf below, before any API analysis. Import and processing messages stay in the dock; no placeholder context card overlays the video.

Uploads saved by an older server without a job keep their project title in the pill, with the next stage action to the right of their title in the dropdown. Interrupted and failed projects offer the unfinished stage in the same row. Clicking starts only that stage, closes the dropdown on success, and changes the search capsule to live progress; pending requests disable duplicate starts. An older server that lacks the processing endpoint produces a restart instruction rather than silently leaving the video waiting.

The rounded video canvas keeps its size as tools open. A stack aligned to the top-right edge contains separate scene, characters, and dialogue cards with generous rounding, light body text, translucent blurred surfaces, and subtle borders. Characters use image-only circular avatars. Hover or focus the stack to reveal individual objects, actions, setting, visible text, limitations, and raw-data cards plus character descriptions. Default cards stay in place as details expand below them. Pin details to keep them open outside hover, including while scenes change. Cards animate on scene changes; empty sections are not rendered.

The search capsule uses the Libraries.dev Border Beam with a full project-accent border, visible even when idle. Settings includes a live Border beam section with independent search/processing styles, the project accent plus eight palette previews, strength, brightness, saturation, glow spread, cycle duration, animated-color and visibility toggles, simulated processing, reset, and copyable settings. These experiments stay in the session and never start processing; reduced motion disables the effect. The beam inherits the project color token for its border and glow without shifting its hue. Status shows progress numbers without a progress line. The Video preview group in Settings provides Play/Pause even during processing previews, a Blur video toggle for both prepared and unprocessed footage, and Hide timeline to give the filmstrip space back to the video. Resetting previews restores automatic blur (on during preparation, off once frames are ready) and the timeline. Opening Settings never starts a paused video; Play is explicit, and closing other navigation panels cannot restart it.

The toolbar near the lower edge of the video keeps search centered, with the play/pause button replacing the search icon inside its leading edge. Playback time sits at the far left; audio and the saved-frame toggle sit at the far right. There is no separate transport pill or time display inside search. Saved-frame mode always shows face boxes and pauses playback. Autoplay is attempted once when a newly loaded video is ready; closing analytics or saved-frame mode never restarts playback. Manual pauses, tab hiding, empty filter results, and interrupted play requests require an explicit Play to resume. Pressing Play while viewing a saved frame switches to video and starts it. Its image size, fit/cover scaling, and crop match the video; face-box geometry follows that same presentation. Video and frames fill the rounded canvas with cover scaling and the same gentle 1.06 zoom, including in full-workspace fullscreen. Old saved fit preferences are ignored. Face boxes use original image coordinates, and character clicks filter appearances. They represent saved-frame detections, not live video tracking.

The thumbnail timeline occupies the black shelf immediately below the video. Thumbnails are 128x46px image-only pills and scroll to support hundreds of scenes. Search preserves frame images; no summary, scene name, or timestamp overlays obscure them. Matching thumbnails load eagerly. Scene names and times remain available as accessible labels and hover titles. Click to select or drag across thumbnails to scrub. The current scene follows playback. Adjacent source scenes play continuously without seeking at their shared boundary. Playback always follows the visible timeline: filtering to three scenes plays only those three in order, skipping excluded source intervals and stopping at the final visible scene. The player time counter represents their combined duration rather than the original video span. There is no duplicate seek slider. Empty timelines pause and disable playback. There are no bottom dots or time capsules.

Double-click a timeline thumbnail to pin it for looping; its project-colored outline and Loop badge remain visible. Play or Space repeats only that scene until another scene is selected. A single click on another timeline or scene-grid thumbnail clears the pin and restores normal ordered playback. A loop also clears if filtering removes its scene. Space toggles play/pause without intercepting spaces typed into search or other editable controls; replay after the queue ends starts at its first scene.

The playhead reads the video clock on every display frame and moves with a transform, independently of React state and the slower native `timeupdate` events. Its small animation loop stops while paused, buffering, or seeking and resumes with playback. Seeks and scene loops snap to the actual media position; thumbnail resizing updates the pixel scale. Scene changes, filtering, and project switches clean up the previous marker's animation and event listeners.

Timeline thumbnails display saved scene frames without character avatars. Character portraits in the context cards and the sidebar character filter remain available for finding scenes with a specific person. Character filters combine with text search and share the filtered playback queue and scene browser.

Search is centered below the video (`/` focuses it). Literal, case-insensitive matching searches only saved evidence content, not serialized JSON keys. The timeline and scene grid share all search, category, and character filters. Matching scenes animate in and out; text matches are highlighted in the scene card and its hover details. Timeline thumbnails remain images during search. Clearing search restores scenes. Reduced-motion preferences remove filter animations.

Words in scene summaries, dialogue, and descriptive context cards are search targets. Hover or keyboard-focus a word to keep it fully visible while other context words fade to 28% opacity; leaving restores the text. Clicking or activating a word fills the shared search field and filters the same timeline, preserving character filters. The reusable `ContextWords` component preserves punctuation, Unicode words, and phrase highlighting without introducing layout shifts. Raw JSON remains ordinary inspectable text.

The scenes tool opens a three-column grid of rounded frame-only thumbnails beside its button, retaining category and character filters. The scene grid and timeline use the same thumbnail component: 128:46 proportions, cover crop, no extra zoom, identical rounded edges, and eager loading during search. Scene names and times remain accessible labels. The panel has no title, close button, scene descriptions, or footer text; its navigation button or Escape closes it. Scrolling never seeks. Scene, character-menu, project-menu, and analytics scroll areas hide scrollbars while retaining wheel, touch, and keyboard scrolling. The character menu has no heading. The former separate evidence tool and panel are removed; evidence belongs to the top-right card.

The character tool opens a portrait web instead of a list. Its largest central avatar is the most frequent known character; other avatars scale with scene frequency and cluster by shared scenes and nearby appearances (within 12 seconds), without connecting lines. Counts deduplicate an identity within each scene. The header shows the number of known identities and unidentified saved appearances; unassigned detections are not assumed to be the same person across scenes. Click an avatar to filter its scenes, click again to clear, or use the header counts to show all characters or unidentified appearances. Portraits share registered-image, saved-face-crop, and placeholder fallbacks with context cards. Opening uses a staggered spring from the center, and the cluster responds subtly to the pointer. Reduced-motion preferences disable these movements. Larger casts scroll without visible scrollbar chrome and open centered on the leading avatar.

Search input stays on the browser's main thread, while a per-project module Web Worker indexes scene text and metadata once and computes text/character/category filters together. Queries carry request IDs so obsolete replies cannot overwrite newer input; switching projects terminates the old worker. Results commit as interruptible React transitions, and existing frames remain visible with a small search activity indicator until the newest results arrive. Snapshot messages are batched rather than cloning the entire movie on every keystroke. If workers are unavailable or fail, the same index runs in short tasks using feature-detected `scheduler.yield()` with a timer fallback. Neither mode calls a search API or starts processing.

The timeline and three-column scene browser render only their visible frames plus a small buffer. Stable results reuse their arrays, playback clock updates do not rebuild the index, and typing does not rerender the player, navigation, or analytics. Context words are tokenized once and only changed highlights update; raw JSON highlighting mounts when its disclosure is opened. The decorative search beam pauses during typing and resumes after a short idle period; this does not delay the search itself. The installed Modern Web Guidance skill is in `.agents/skills/modern-web-guidance` at the repository root.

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
        project-progress.tsx   Thinking Orb and measured progress fill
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
        analytics-boundary.tsx  Contain analytics failures within the panel
        ambient-video.tsx     Muted, blurred preparation backdrop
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

The viewer bundles open-source Poppins at weights 300, 400, 500, and 600 through Fontsource, with system fallback for additional scripts. The project control follows the compact dark pill reference, with a circular leading mark, a title, and muted counts. Its live indicator uses [Thinking Orbs](https://libraries.dev/orbs); search focus and active queries use [Border Beam](https://libraries.dev/beam). Analytics is included at startup and has a scoped error boundary, so loading or rendering analytics cannot replace the player with a blank page. Shared CSS tokens control type, black/charcoal surfaces, soft yellow accents, spacing, icons, rounding, and motion. Reduced-motion preferences disable transitions and entrance animations.
