# Local video workspace

A desktop canvas for exploring saved video analysis. React, TypeScript, Radix/shadcn controls, and a standard-library Python server. Browsing never starts processing or provider requests.

**Admin tools > White mode** switches the workspace surfaces, panels, search dock, and controls to a light presentation theme. Dark remains the default. The choice is saved locally, survives reloads and preview resets, and syncs across open tabs; video and frame imagery retain their original colors. The left navigation and right audio/frame/fullscreen controls stay white over the footage in either theme.

## Agent search measurements

Search returns at most 10 best matches and retrieves summary pages of at most 10 scenes. It can read further pages or full context when necessary. Each model round is capped at 1,600 output tokens; agent evidence is restricted to scene ID, start/end times, evidence availability, visual summary, setting, objects, subjects, visible actions, and character actions without identity fields. `search_dialogue` searches transcript text; `search_video_segments` can merge weak visual hits with transcript matches without extra agent calls. Search and browse tools accept optional `time_min_seconds` and `time_max_seconds`. Original dialogue with timestamps is still opt-in through `include_dialogue=true` on visual tools; responses may include dialogue when a merged transcript hit is returned. All scene tools enforce the privacy allowlist, including context and neighboring scenes. Limitations, visible text, character/face IDs, appearance/emotion fields, and dialogue summaries are excluded. Answers return strict JSON with a `found` boolean; validation retries once before failing. Saved project analysis and ordinary local filtering retain their existing fields.

**Admin tools > Agentic search** and **Analytics** show saved per-project request history, replacing character coverage. Each request shows elapsed seconds, tool calls, distinct scenes read, returned scene IDs and estimated USD. Analysis refreshes after each completed or failed search and when returning to the tab; incompatible server responses show an explicit restart/refresh error. Expand the question for individual model-round and tool timings. Refresh or load older requests as needed. New records are saved in `data/<video_id>/agent_requests/`; older activity cannot be reconstructed. Missing model usage or unknown pricing stays unrecorded, with known partial cost shown separately. Estimates use standard [GPT-6 Luna prices](https://developers.openai.com/api/docs/models/gpt-6-luna), checked 2026-11-15, and reported cached/token usage; actual billing may differ. Questions are saved locally with measurements, without provider response bodies or credentials.

## Run

During agentic search, tool calls and results appear automatically beside the orb, with elapsed seconds and a tool-call count. Expand any tool entry to inspect its arguments and returned evidence. The input is read-only; activity, pause, clear, and send buttons are hidden while the request runs. **Activity** remains available beside the input after a result or error. These are real backend events, not generated reasoning text. Admin previews include preparing, waiting for response, and using a tool. The search endpoint streams newline-delimited JSON when requested and remains compatible with ordinary JSON clients.

Agentic search is available in the existing search capsule: type to filter locally, then click Send or press Enter to ask about the selected video. Configure the server's `OPENAI_API_KEY` and install the processing requirements first. Search defaults to `gpt-6-luna`, reasoning `none`; optional `OPENAI_SEARCH_MODEL` changes only the search model. Restart Python after changing credentials or backend code.

During an agent request, the capsule shows a thinking orb and the video frame pulses with a stronger inner border and an outer halo. The outer beam sits outside the clipped video surface, and the inner glow is sized for the full video frame. Reduced motion and the Admin search-pulse toggle affect both beams. While waiting, the capsule shows a thinking orb. Scene results filter the timeline; text answers expand upward at the same width with the project picker attached above them. Click timestamped scene pills to seek. Clear or edit to return to local search. Admin tools → Agentic search previews thinking, scene results, answers, and errors without provider requests and shows persistent per-project request measurements with expandable model/tool details.

The server routes are `POST /api/videos/<video_id>/search` and the read-only stateless MCP endpoint `POST /api/videos/<video_id>/mcp`. Responses function calls bridge to the local MCP dispatcher; a remote server or tunnel is unnecessary for this local mode. Tools read metadata, ranked word matches, paginated scene summaries, and neighboring context from the selected project only. No embeddings or chat history are created. The model receives the source scene/time captured before typing changed the local selection. See [agentic search details](../README.md#implemented-agentic-search-in-the-local-dock) for limits, caveats, and the future remote MCP option.

Offline agent/server checks: `python -m unittest postprocess.test_agent_search postprocess.test_search_history postprocess.test_postprocess -v`. Frontend regression checks: `npm --prefix postprocess/ui test`. Live provider access is not required for either suite.

From the repository root, with the Python virtual environment created:

```powershell
npm --prefix postprocess/ui ci
npm --prefix postprocess/ui run build
.\.venv\Scripts\python.exe -m postprocess.serve
```

Open <http://127.0.0.1:8000>. Rebuild and refresh after frontend changes; restart Python after server changes. For live UI development, run `npm --prefix postprocess/ui run dev` while Python serves port 8000.

## Workspace

The reference-inspired workspace sits on a black background with one rounded dark shell, tuned primarily for 1920x1080 screens. Compact icon navigation occupies the left side of the bottom toolbar, replacing playback time, and rises with the timeline when a panel opens. A small project tab extends above the centered search capsule and expands upward into the project list. It closes on outside click, focus leaving the picker, or Escape. Edit appears inside it for the current project; Enter saves and Escape cancels. Names persist on the server separately from pipeline manifests. Add a project appears inside the expanded picker and opens the native file browser. Uploads stream to disk, accept videos up to 4 GB, and reuse the pipeline SHA-256 IDs so adding an existing video preserves its analysis. Errors appear beside the project control without replacing the current video.

Uploads use `POST /api/videos`; processing stages use `POST /api/videos/<video_id>/process` with JSON `{"stage":"…"}` and optional `"service_tier":"flex"` when `stage` is `analysis`.

Each project gets an automatic accent from Color Thief (`colorthief`), with no manual color picker. Twenty distinct saved frames nearest evenly spaced source-time positions are sampled when available. Projects with fewer saved frames use twenty evenly spaced captures from a separate paused decoder; the visible player is never played or sought for extraction. If the source cannot decode, available saved frames provide a fallback. Small canvases crop black borders before OKLCH palette extraction. Near-black, near-white, and neutral colors are excluded from hue selection; recurring hue families outrank a saturated object from one shot. The winning hue is brightened for the dark canvas, with a contrasting button foreground. Monochrome footage receives a neutral accent.

Complete accents are stored in project metadata separately from pipeline manifests, with a local cache if persistence is unavailable. Cache keys include the sampling version and selected source frames; source changes invalidate the cache. Renaming and concurrent accent updates preserve both fields. Switching projects cancels old extraction and restores the target project's color, with a short color transition. Sampling failures retain a usable fallback and incomplete attempts can retry later. Search, playback position, filtering, and scene changes do not recompute the accent. Play controls, timeline markers, search highlights/focus, selected tools, and character rings share the same accent and its translucent variants.

New uploads are immediately playable and remain in the project menu after refresh. Adding a video only saves it. Each next stage requires a separate click beside the project title: Detect scenes, Transcribe audio, Build face bank, then Send to API. Install the [processing dependencies](../README.md#preprocessing-setup) for local stages; only Send to API requires a configured API key and makes provider requests. Browsing existing projects makes no provider requests.

During upload, the search capsule becomes a status bar with measured byte progress, replacing Play with a transparent thinking orb and activating its inner pulse. Search is unavailable during processing and its query is preserved. After each explicit stage click the same capsule shows that stage: scene detection/frame extraction, audio preparation/transcription, face-bank construction, or API analysis. Scene detection shows its detected-scene count beside the decoded-frame percentage; voice progress measures transcribed source seconds and shows the saved segment count, and extraction/face/API progress counts completed frames. Stages without measurable totals show an indeterminate activity animation. Scene-count updates cut small gaps into a moving straight line between the stage label and count; the display represents polled detection updates rather than exact cut timestamps. Frame extraction shows up to eight 64px previews with 8px gaps, newest on the right and fading at the left. Flex layout keeps batched arrivals from overlapping. Face-bank portraits stay 32px wide with 8px gaps, newest on the left; older portraits move right and lose opacity without shrinking. Upload byte particles travel left to right. Each visual has a pause control and respects reduced motion. Admin previews simulate arrivals with solid project-accent placeholders without fetching images or running processing; transcription stays unchanged. The dropdown stays a compact project list, without a checklist or explanatory block above it. Each stage returns immediately to search and waits for the next explicit action in the picker; playback remains paused after processing. Context loads automatically once API analysis completes.

One background worker executes explicitly selected stages in order; a per-project lock prevents duplicate runs. Status persists locally in `ingestion.json`, and private CLI output stays in `ingestion.log`. Failed, interrupted, or partial jobs offer the unfinished stage action beside the title, reusing existing pipeline checkpoints. Requests name their selected stage; premature API requests are rejected, and repeating a completed stage request cannot advance the workflow. A completed analysis is reused without new requests. Status polling reconnects after temporary network failures and stops when work finishes. Until the scene stage finishes, no placeholder timeline or playback controls are rendered. The whole search/project dock is centered over a muted, blurred autoplay backdrop, showing disabled search while waiting or live progress during processing. Once local frames are ready, the dock animates to the lower edge of the video and the actual timeline appears in the black shelf below, before any API analysis. Import and processing messages stay in the dock; no placeholder context card overlays the video.

Uploads saved by an older server without a job keep their project title in the pill, with the next stage action to the right of their title in the dropdown. Interrupted and failed projects offer the unfinished stage in the same row. Clicking starts only that stage, closes the dropdown on success, and changes the search capsule to live progress; pending requests disable duplicate starts. An older server that lacks the processing endpoint produces a restart instruction rather than silently leaving the video waiting.

The rounded video canvas keeps its size as tools open. A fully rounded context island sits at the top center, starting as a 480px-wide, single-line pill with left-side avatars and a centered text-and-icon group. Character bubbles lead, followed by a scene or dialogue icon and the text; scene numbers and the right-side disclosure chevron are omitted. Hover or keyboard focus smoothly expands it mainly sideways to a horizontal strip of scene details separated by subtle vertical dividers, with category icons and labels above the content. The left content icon also opens details by tap. Pin appears on hover or focus and keeps details open across scenes; Escape collapses it. The top text reveals up to two lines on expansion and scrolls for longer content. Dialogue or scene details already shown at the top are not repeated in the expanded row; when dialogue leads, its scene description remains available below. The detail strip scrolls horizontally when needed within a bounded height. Individual card backgrounds, borders, and category counts are omitted. The saved-frame button stays available beside audio and fullscreen controls without an admin toggle. Raw JSON is absent by default and can be enabled with Raw scene JSON in Admin tools. Reduced motion removes sizing animations; browsers without intrinsic-size interpolation use an animated grid fallback.

The search crown and timeline share a quiet static SVG outline. An inner accent glow pulses inside search only while it is focused or processing is running. Settings includes **API processing** (Standard vs Flex segmented control, with a subtle **50% off** pill on Flex, stored in browser `localStorage` and applied to the next **Send to API** click) as well as Search pulse controls for enabling the effect, strength, spread, duration, simulated processing, and reset. These preview controls stay in the session and never start processing. Only opacity animates; reduced motion keeps the glow static. Failed processing shows a static warm outline and its actual error message. Status shows progress numbers without a progress line. During API analysis, the right side shows outgoing/incoming arrow icons with request and response counts, followed by the estimated dollar cost for the current run. Cached scenes and internal SDK network retries are excluded from request counts; API error responses count as received, while connection failures do not. Cost uses reported token usage and the existing model pricing calculation, excluding pending requests. Missing counters or pricing show a dash. Status polling carries these values without extra diagnostics requests, and the Analysis admin preview simulates them without sending requests. The Video preview group in Settings provides Play/Pause even during processing previews, a Blur video toggle for both prepared and unprocessed footage, and Hide timeline to give the filmstrip space back to the video. Resetting previews restores automatic blur (on during preparation, off once frames are ready) and the timeline. Opening Settings never starts a paused video; Play is explicit, and closing other navigation panels cannot restart it.

The toolbar near the lower edge of the video keeps search centered, with the play/pause button replacing the search icon inside its leading edge. Compact navigation icons sit at the far left; audio, saved-frame, and fullscreen controls sit at the far right. Playback time is omitted. A quiet down chevron at the right of search hides the timeline; it disappears while hidden. Typing, searching a context word, changing a character/category filter, or clearing filters restores the timeline. There is no separate transport pill or time display inside search. Saved-frame mode always shows face boxes and pauses playback. Autoplay is attempted once when a newly loaded video is ready; closing analytics or saved-frame mode never restarts playback. Manual pauses, tab hiding, empty filter results, and interrupted play requests require an explicit Play to resume. Pressing Play while viewing a saved frame switches to video and starts it. Its image size, fit/cover scaling, and crop match the video; face-box geometry follows that same presentation. Video and frames fill the rounded canvas with cover scaling and the same gentle 1.06 zoom, including in full-workspace fullscreen. Old saved fit preferences are ignored. Face boxes use original image coordinates, and character clicks filter appearances. They represent saved-frame detections, not live video tracking.

The thumbnail timeline occupies the black shelf immediately below the video. Thumbnails are 128x46px image-only pills and scroll to support hundreds of scenes. Search preserves frame images; no summary, scene name, or timestamp overlays obscure them. Matching thumbnails load eagerly. Scene names and times remain available as accessible labels and hover titles. Click to select or drag across thumbnails to scrub. The current scene follows playback. Adjacent source scenes play continuously without seeking at their shared boundary. Playback always follows the visible timeline: filtering to three scenes plays only those three in order, skipping excluded source intervals and stopping at the final visible scene. There is no duplicate seek slider. Empty timelines pause and disable playback. There are no bottom dots or time capsules.

Double-click a timeline thumbnail to pin it for looping; its project-colored outline and Loop badge remain visible. Play or Space repeats only that scene until another scene is selected. A single click on another timeline or scene-grid thumbnail clears the pin and restores normal ordered playback. A loop also clears if filtering removes its scene. Space toggles play/pause without intercepting spaces typed into search or other editable controls; replay after the queue ends starts at its first scene.

The playhead reads the video clock on every display frame and moves with a transform, independently of React state and the slower native `timeupdate` events. Its small animation loop stops while paused, buffering, or seeking and resumes with playback. Seeks and scene loops snap to the actual media position; thumbnail resizing updates the pixel scale. Scene changes, filtering, and project switches clean up the previous marker's animation and event listeners.

Timeline thumbnails display saved scene frames without character avatars. Character portraits in the context cards and the sidebar character filter remain available for finding scenes with a specific person. Character filters combine with text search and share the filtered playback queue and scene browser.

Search is centered below the video (`/` focuses it). Literal, case-insensitive matching searches only saved evidence content, not serialized JSON keys. The timeline and scene grid share all search, category, and character filters. Matching scenes animate in and out; text matches are highlighted in the scene card and its hover details. Timeline thumbnails remain images during search. Clearing search restores scenes. Reduced-motion preferences remove filter animations.

Words in scene summaries, dialogue, and descriptive context cards are search targets. Hover or keyboard-focus a word to keep it fully visible while other context words fade to 28% opacity; leaving restores the text. Clicking or activating a word fills the shared search field and filters the same timeline, preserving character filters. The reusable `ContextWords` component preserves punctuation, Unicode words, and phrase highlighting without introducing layout shifts. Raw JSON remains ordinary inspectable text.

The scenes tool opens a three-column grid of rounded frame-only thumbnails beside its button, retaining category and character filters. The scene grid and timeline use the same thumbnail component: 128:46 proportions, cover crop, no extra zoom, identical rounded edges, and eager loading during search. Scene names and times remain accessible labels. The panel has no title, close button, scene descriptions, or footer text; its navigation button or Escape closes it. Scrolling never seeks. Scene, character-menu, project-menu, and analytics scroll areas hide scrollbars while retaining wheel, touch, and keyboard scrolling. The character menu has no heading. The former separate evidence tool and panel are removed; evidence belongs to the top-center context island.

The character tool opens a portrait web instead of a list. Its largest central avatar is the most frequent known character; other avatars scale with scene frequency and cluster by shared scenes and nearby appearances (within 12 seconds), without connecting lines. Counts deduplicate an identity within each scene. The header shows the number of known identities and unidentified saved appearances; unassigned detections are not assumed to be the same person across scenes. Click an avatar to filter its scenes, click again to clear, or use the header counts to show all characters or unidentified appearances. Portraits share registered-image, saved-face-crop, and placeholder fallbacks with context cards. Opening uses a staggered spring from the center, and the cluster responds subtly to the pointer. Reduced-motion preferences disable these movements. Larger casts scroll without visible scrollbar chrome and open centered on the leading avatar.

Search input stays on the browser's main thread, while a per-project module Web Worker indexes scene text and metadata once and computes text/character/category filters together. Queries carry request IDs so obsolete replies cannot overwrite newer input; switching projects terminates the old worker. Results commit as interruptible React transitions, and existing frames remain visible with a small search activity indicator until the newest results arrive. Snapshot messages are batched rather than cloning the entire movie on every keystroke. If workers are unavailable or fail, the same index runs in short tasks using feature-detected `scheduler.yield()` with a timer fallback. Neither mode calls a search API or starts processing.

The timeline and three-column scene browser render only their visible frames plus a small buffer. Stable results reuse their arrays, playback clock updates do not rebuild the index, and typing does not rerender the player, navigation, or analytics. Context words are tokenized once and only changed highlights update; raw JSON highlighting mounts when its disclosure is opened. The inner search glow animates opacity only while focused or processing, without updating React state each frame. The installed Modern Web Guidance skill is in `.agents/skills/modern-web-guidance` at the repository root.

### Character and image performance

Navigation stays in a fixed horizontal row. The character web packs circles along the existing cluster frontier with spatial collision buckets, rather than scanning the entire surface. Large snapshots are indexed and packed in a dedicated worker; snapshot messages are batched, stale width/project replies are ignored, and completed layouts are reused. Unsupported or failed workers use short tasks with `scheduler.yield()` and a timer fallback. Only small casts use synchronous first-paint layouts. Circle areas reflect appearance counts, with readable minimum sizes and a larger range for frequent characters. All portraits scale in from largest to smallest within two seconds. Per-layout CSS delays control the stagger; reduced motion shows the finished layout immediately. Appearance badges sit outside the animated portrait layers so neighboring avatars cannot obscure them. Entry avoids animated blur and pointer-driven updates across all portraits.

Timeline and scene-grid images use 128px or 256px JPEG previews selected with `srcset` and `sizes`. Avatars and actual face crops use copies capped at 112px. Visible thumbnails load eagerly, buffered/offscreen images load lazily, and the hidden filmstrip has lower network priority. Missing copies fall back to the original image. The original pipeline frames remain the source for analysis and detailed frame inspection.

The server generates previews on demand in `frames/.preview/v1/`, `faces/.preview/v1/`, or `analysis/optimized_frames/.preview/v1/`. These disposable caches publish atomically, limit concurrent image encoding, and regenerate when the source timestamp changes. Images receive browser caching and ETags; hashed frontend assets are immutable, while project/status data stays fresh. To warm existing projects without restarting an active processing server:

```powershell
.\.venv\Scripts\python.exe -m postprocess.previews
```

An older running backend can serve these warmed copies immediately. Automatic generation for future files and conditional image responses take effect after the normal backend restart; active processing should finish first.

Workspace Send to API actions read the project `.env` configuration for each run, ahead of unrelated inherited OpenAI settings. A metadata check rejects missing or expired credentials before preparing movie frames, without sending an analysis request. Authentication failures expose a specific recovery message and preserve saved processing work. Direct analysis CLI environment precedence is unchanged.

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
        scene-info.tsx         Centered context island, horizontal evidence, pinning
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
.\.venv\Scripts\python.exe -m unittest postprocess.test_postprocess postprocess.test_ingestion postprocess.test_previews -v
npm --prefix postprocess/ui test
npm --prefix postprocess/ui run build
```

Browser checks cover 1280x720, 1440x900, and 1920x1080; the timeline must remain inside the video border and search must remain below it at each size. The shell also adapts to smaller viewports without horizontal page overflow. A 700-scene fixture checks fixed-size scrolling, final-scene access, object-search highlighting, and animated filtering/restoration. Frontend tests also cover literal markup-safe highlights, shared filters, frame geometry, portraits, shortcuts, and diagnostics. Server tests check saved measurements, unknown values, private-field exclusion, and path restrictions.

Playback verification additionally uses real media with three non-contiguous half-second scenes: it checks gap skipping, ordered completion, repeated single-scene loops, loop release, Space handling, and thumbnail seeking.

The viewer bundles open-source Poppins at weights 300, 400, 500, and 600 through Fontsource, with system fallback for additional scripts. The project control follows the compact dark pill reference, with a circular leading mark, a title, and muted counts. Its live indicator uses [Thinking Orbs](https://libraries.dev/orbs); search focus and running processing use a CSS inner pulse. Analytics is included at startup and has a scoped error boundary, so loading or rendering analytics cannot replace the player with a blank page. Shared CSS tokens control type, black/charcoal surfaces, soft yellow accents, spacing, icons, rounding, and motion. Reduced-motion preferences disable transitions and entrance animations.
