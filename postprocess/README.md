# Local video dashboard

The frontend, generated assets, and local server all live in `postprocess/`.
The UI is adapted from the official [shadcn dashboard-01 block](https://ui.shadcn.com/blocks).
It uses the neutral shadcn theme, locally bundled Geist font, registry components, and shadcn charts backed by Recharts.

From the repository root, build the frontend and start the viewer:

```powershell
cd postprocess/ui
npm ci
npm run build
cd ../..
.\.venv\Scripts\python.exe -m postprocess.serve
```

Open <http://127.0.0.1:8000>. No API calls or new analysis are needed.
After changing frontend code, rebuild and refresh. For live development, run `npm run dev` in `postprocess/ui` while the Python server runs on port 8000.

## Views

- **Scene explorer:** one persistent video player, real timeline seeking, scrolling previews, searchable scenes, and timestamped evidence. Frame mode pauses playback and shows the original image with clickable, labeled face boxes.
- **Analysis overview:** dashboard statistic cards, face detections across the source timeline, and a sortable character coverage table. Selecting a chart point opens that scene. Exploring a character filters and seeks to its first matching scene. Opening the overview pauses the video.

All overview statistics use the complete selected snapshot, independently of explorer filters. Transcript counts deduplicate passages assigned to multiple scenes. Face matching percentages describe saved detections, not people visible throughout the entire video. The overview loads its chart code when opened.

## Structure

```text
postprocess/
  serve.py                  Local files, video discovery, and byte-range playback
  test_postprocess.py       HTTP and restricted-file-access tests
  ui/
    components.json         shadcn registry configuration
    package.json            Build, development, and test scripts
    src/
      App.tsx               Data loading, filtering, playback, and navigation
      index.css             shadcn theme tokens and media fullscreen support
      components/
        app-sidebar.tsx     Adapted dashboard-01 sidebar
        site-header.tsx     Adapted dashboard-01 header
        section-cards.tsx   Snapshot statistics
        chart-area-interactive.tsx  Scene face-detection chart
        data-table.tsx      Character coverage and navigation
        analysis-overview.tsx      Dashboard composition
        scene-browser.tsx  Search, scene filters, and scrolling list
        video-player.tsx   Single source player and timeline
        face-frame.tsx     Original-image face geometry
        scene-evidence.tsx Scene observations and transcript
        ui/                Registry-owned shadcn components
      lib/                 Data types, timing, and coordinate helpers
      hooks/               shadcn sidebar responsiveness
      viewer.test.tsx      All frontend tests
    dist/                   Generated build, ignored by Git
```

The starter block's demo records, account menu, placeholder navigation, and unused dependencies have been removed. Components retain shadcn styling; application composition uses Tailwind utilities. The native video and face overlay geometry are the domain-specific elements.

## Checks

```powershell
.\.venv\Scripts\python.exe -m unittest postprocess.test_postprocess -v
cd postprocess/ui
npm test
npm run build
```

Frontend tests exercise seeking, scene scrolling, filtering, face alignment, frame mode, dashboard statistics, and dashboard-to-explorer navigation. They use a DOM environment without media decoding; visual layout still needs browser review.
