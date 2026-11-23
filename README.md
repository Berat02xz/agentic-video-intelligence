# Video Context Understanding

An AI-powered video understanding and retrieval system that combines timestamped transcripts and visual analysis to support semantic search and evidence-grounded answers about video content.

This research project is being developed as a diploma thesis. Users will be able to upload videos, search for moments using natural language, ask questions, and play the supporting video segments at their original timestamps.

## Project status

The local preprocessing pipeline, structured frame analysis, and React dashboard are implemented. Preprocessing registers videos, detects cuts, extracts frames/audio, matches anonymous characters locally, and transcribes speech. The `process/` stage analyzes labeled, optimized frames with GPT-6 Luna via **Batch** jobs, **immediate Standard** Responses requests, or **immediate Flex** (`service_tier: flex`) for half of Standard pricing. Character descriptions include appearance, visible actions, expressions, and cautious emotion interpretations. The `postprocess/` dashboard uploads videos, runs explicitly selected stages with live progress (using Standard by default, or Flex when toggled in **Settings/Admin**), and browses saved scenes, transcripts, character evidence, and analysis statistics. Agentic search uses the OpenAI Responses API with a local read-only MCP bridge over saved evidence, parallel tool calling, stop-word/stem/IDF ranking, and `neighbors=6` sequence inspection. All Python tests live in `tests/`. Evidence and agent telemetry persist as JSON under `data/<video_id>/` (no FastAPI, PostgreSQL, or pgvector in this prototype). Local semantic embeddings (#4 in the roadmap) and cross-video indexing remain optional thesis extensions; the architecture, parameters, and roadmap below describe both the implemented system and longer-term targets.

## Quick start: open the website

Run these commands in PowerShell from the repository root. You need Python 3.11 or 3.12 and Node.js 22.12+ or 24 LTS for the frontend build.

```powershell
# First-time setup: skip this if .venv already exists.
python -m venv .venv

# Install frontend dependencies and build the website.
npm --prefix postprocess/ui ci
npm --prefix postprocess/ui run build

# Start the local server and leave this terminal running.
.\.venv\Scripts\python.exe -m postprocess.serve
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000). Stop the server with `Ctrl+C`. On later runs, only the last command is needed unless you changed the frontend; rebuild it after changes. If port 8000 is occupied, add `--port 8001` and open port 8001 instead.

Browsing existing results uses Python's standard library and requires no API key or database. The + action saves the uploaded video. Separate buttons beside its project title start Detect scenes, Transcribe audio, Build face bank, and Send to API, in that order. Local processing needs the [processing dependencies](#preprocessing-setup); only the explicit Send to API action requires a server-side API key. The project pill shows live progress for the selected stage and waits when it finishes. The viewer reads existing results from `data/`; with no saved videos, the dashboard shows an empty library. To inspect another output folder, start the server with `--data-dir "D:\path\to\data"`.

For live frontend development, keep the Python server on port 8000 and run this in a second terminal:

```powershell
npm --prefix postprocess/ui run dev
```

Open the local URL printed by Vite. It reloads frontend changes and proxies video and API requests to the Python server. See [postprocess/README.md](postprocess/README.md) for the dashboard views, structure, and checks.

## Video storage and cleanup

`Videos/` is an optional input folder, ignored by Git. It is not required to run the dashboard. Both CLI registration and dashboard uploads save an independent source copy in `data/<video_id>/source.<extension>`, alongside the project's manifests and processing results. The dashboard uses that registered copy for playback and later processing.

You can delete an input video, or the entire `Videos/` folder, once every video you want to keep has a complete registered copy. Compare SHA-256 hashes before removing an original:

```powershell
Get-FileHash -LiteralPath ".\Videos\example.mp4" -Algorithm SHA256
Get-FileHash -LiteralPath ".\data\<video_id>\source.mp4" -Algorithm SHA256
```

Replace the example paths with your actual input and registered source; both hashes should match. Unregistered files in `Videos/` have no saved copy and must be kept or backed up separately. Keep the `data/` project folders: they contain the sources needed for playback, extracted evidence, and saved API results. If you selected a custom output root, check that location instead. Local media and results are ignored by Git, so a Git checkout does not restore them.

After deleting the input, use `data/<video_id>` for frame analysis and Batch collection, or pass `data/<video_id>/source.<extension>` to preprocessing when resuming local stages. Commands pointing to the deleted input path will fail. You can find the video ID in its folder name under `data/`.

## GitHub repository description

> AI-powered video understanding and semantic search using transcripts, visual analysis, and MCP tools to answer questions with timestamped evidence.

## Architecture

The system has two connected flows:

1. **Background ingestion:** process a video once and store searchable evidence.
2. **Interactive retrieval:** search that evidence and use it to answer questions.

Expensive transcription and visual analysis happen during ingestion. Questions reuse stored results instead of reprocessing the entire video.

| Component | Responsibility |
| --- | --- |
| React frontend | Video upload, processing progress, library, search/chat, and timestamped playback |
| Python server (`postprocess/serve.py`) | HTTP API, static UI, subprocess stage control, media byte-range serving, agent search |
| CLI stages (`preprocessing/`, `process/`) | Audio/frame extraction, transcription, visual analysis, and JSON persistence |
| Media storage | Original videos, extracted audio, selected frames, and thumbnails under `data/<video_id>/` |
| JSON evidence store | Manifests, scenes, transcripts, analysis, and per-request agent telemetry on disk |
| Local MCP bridge (`postprocess/retrieval.py`) | Read-only project-scoped tools; JSON-RPC at `POST /api/videos/<id>/mcp` |
| Agent search (`postprocess/agent_search.py`) | OpenAI Responses loop executing MCP tools in-process (no remote MCP server) |
| OpenAI APIs | Visual analysis and grounded answers from retrieved evidence |

### Implemented stack (local prototype)

| Layer | Choice |
| --- | --- |
| Frontend | React and TypeScript (Vite build served by Python) |
| Backend | Python `ThreadingHTTPServer` and hand-written JSON routes |
| Retrieval | `postprocess/retrieval.py` over JSON files; lexical `search_video_segments` with stop-word/stem/IDF ranking |
| Agent integration | OpenAI Responses API + in-process MCP dispatch (same tool schema as Streamable HTTP MCP) |
| Media processing | FFmpeg via preprocessing CLI |
| Persistence | Per-video folders under `data/`; progress and results in JSON (no database) |
| Processing | Explicit dashboard or CLI stage launches; subprocess output streamed into the UI |

FastAPI, PostgreSQL, pgvector, a separate background worker database, and remote MCP are not part of this repository's implementation. REST-shaped routes and MCP tools share the same `VideoEvidence` retrieval code. Processing continues when the browser closes because CLI stages write checkpoints to disk.

Transcription, frame-analysis models, sampling settings, and segmentation parameters were selected through evaluation on this stack. Optional **future** work: embedding-backed 1-hop semantic retrieval (roadmap #4), not required for the current lexical MCP bridge.

## Video ingestion flow

```mermaid
flowchart TD
    A[Upload video] --> B[Store original and create job]
    B --> C[Inspect video metadata]
    C --> D[Extract audio]
    C --> E[Select and extract frames]
    D --> F[Timestamped transcription]
    E --> K[Local face detection and character matching]
    K --> G[Structured visual analysis with character IDs]
    F --> H[Build timestamped segments]
    G --> H
    H --> J[Video becomes searchable via saved JSON evidence]
```

### 1. Register the video

- Assign a stable video ID and store the original file.
- Record duration, stream information, and other metadata.
- Create a persistent processing job with stage and progress information.

### 2. Extract audio and representative frames

- Extract an audio track for transcription.
- Start with configurable frame sampling.
- Preserve each frame's timestamp relative to the original video.
- Add scene detection and duplicate removal after establishing a working baseline.
- Resize frames according to measured analysis quality and cost.

### 3. Transcribe speech

Store transcript segments with start/end timestamps. The initial version understands audio through speech transcription. Music and other non-speech sound recognition are later extensions.

### 4. Analyze selected frames

Produce structured observations covering visible people, objects, settings, actions, and readable text. Attach every observation to its source frame and timestamp, and validate responses before storing them.

Frame observations describe what is visible. They should not invent identities or events that are unsupported by the image.

### 5. Build retrieval segments

Combine visual observations and overlapping transcript excerpts into meaningful time ranges. Each segment keeps its video ID, start/end times, and references to its source evidence.

Example segment:

> **Video 12, 02:14–02:26:** A person enters a kitchen and places a red bag on a table. Transcript: “I brought everything we need.”

Retain the original transcript records and frame observations. Segmentation can then be changed without paying to repeat the original analysis.

### 6. Index the evidence

The implemented prototype stores searchable scene analysis, transcripts, and agent-request telemetry as JSON files. Keyword search runs in `search_video_segments` over allowed visual fields (and optional dialogue). **Optional future work:** segment embeddings for hybrid lexical + semantic retrieval (roadmap #4); direct image embeddings can be evaluated later.

## Processing many frames

Support two modes using the same validated result schema:

| Mode | Where | Behavior | Intended use |
| --- | --- | --- | --- |
| Standard (immediate) | Dashboard **Send to API**, CLI `--mode immediate` | Synchronous Responses requests, default SDK timeout | Interactive runs and the dashboard default |
| Flex (immediate) | Dashboard **Admin → API processing**, CLI `--mode immediate --service-tier flex` | Same schema with `service_tier: flex`; Batch-rate tokens, slower responses, 15-minute client timeout, exponential backoff on Flex capacity `429` errors (not charged) | Cost-sensitive dashboard or CLI runs that can wait |
| Batch | CLI only (`--mode batch` / `collect`) | Asynchronous OpenAI Batch jobs; half of Standard token rates | Larger offline ingestion |

Flex is documented in [OpenAI’s Flex processing guide](https://developers.openai.com/api/docs/guides/flex-processing). For supported models such as **gpt-6-luna**, Flex token prices match Batch (50% of Standard).

OpenAI's Batch API currently offers a 50% discount compared with synchronous requests and a 24-hour processing window for supported requests. Batch outputs must be matched by `custom_id`, because output order can differ from input order. See the [official Batch API documentation](https://developers.openai.com/api/docs/guides/batch).

```text
Prepare requests with stable IDs
    -> Submit batch and save batch ID
    -> Worker checks batch status periodically
    -> Download and validate results
    -> Save successes and retry failed items
    -> Build segments and embeddings
```

The local implementation streams requests into bounded Batch input files and persists progress and identifiers in JSON. A future worker can move this state into database jobs.

Submitting multiple requests in a batch and including multiple images in one request are separate decisions. Small groups of nearby frames may improve temporal context; evaluate this while preserving frame IDs in the returned observations.

### Recovery and reproducibility

- Persist progress at each processing stage.
- Save successful analysis results before retrying failures.
- Make result imports idempotent so retries do not create duplicate evidence.
- Record model, prompt, and processing configuration versions.
- Track usage, estimated cost, failures, and processing duration.
- Keep ingestion state separate from search readiness; failed or incomplete processing should be visible in the UI.

## Search and question-answering flow

### Implemented: agentic search in the local dock

Typing still filters scenes locally and reveals the timeline. The right-hand hide control becomes a Send arrow while the input contains text. Click Send or press Enter to ask GPT-6 Luna using the server's `OPENAI_API_KEY`; composition Enter does not submit. The key stays on the Python server. Install `requirements.txt` for this feature and restart the server after configuring credentials. Optional `OPENAI_SEARCH_MODEL` overrides the search model independently of frame analysis; its default is `gpt-6-luna`, with reasoning effort `none` and no provider-side response storage.

The Python endpoint `POST /api/videos/<video_id>/search` runs a bounded Responses function-calling loop. It discovers and executes tools through the same project-scoped MCP JSON-RPC dispatcher exposed at `POST /api/videos/<video_id>/mcp`. This is a local MCP bridge: OpenAI emits function calls and Python executes MCP tool calls in-process. OpenAI does not connect directly to localhost. The MCP endpoint supports stateless Streamable HTTP JSON responses, protocol version `2025-06-18`, initialization, ping, tool discovery, and read-only tool calls. It is intended for local clients. Remote MCP would need a reachable secured server or a Secure MCP Tunnel; neither is configured automatically. See the official [function calling](https://developers.openai.com/api/docs/guides/function-calling) and [MCP documentation](https://developers.openai.com/api/docs/guides/tools-connectors-mcp).

| Local tool | Evidence available |
| --- | --- |
| `list_videos` | Selected project's metadata, duration, and analysis coverage |
| `search_video_segments` | Stop-word-filtered, stemmed, IDF + action-weighted OR keyword search over saved descriptions; weak visual hits automatically merge transcript matches (`limit` 1–10; optional `time_min_seconds` / `time_max_seconds`) |
| `search_dialogue` | Transcript-only keyword search with dialogue returned (`limit` 1–10; optional time window) |
| `get_video_scenes` | Chronological scene summaries, including the ending, with pagination (`limit` 1–10; optional time window) |
| `get_segment_context` | A scene's complete saved observations/dialogue and up to six neighbors each side (`neighbors` 0–6) |

#### Parameter choices & design rationale (thesis reference)

1. **Preprocessing (`preprocessing/`):**
   * **Scene cuts (`threshold=27.0`, `min_scene_seconds=0.6`):** `PySceneDetect` content-threshold cuts avoid micro-fragments shorter than 0.6s while capturing rapid action edits; one midpoint frame is extracted per scene so cost scales with narrative cuts rather than raw FPS.
   * **Transcription (`faster-whisper` `small`, `compute_type="int8"`, `beam_size=5`, `vad_threshold=0.35`):** Runs locally on CPU/CUDA with Silero VAD to suppress music/silence hallucinations and preserve word-level timestamps for exact scene alignment.
   * **Local character bank (`InsightFace` `buffalo_l`):** `detection_score=0.6`, `detection_edge=640`, `min_face_size=40`, `min_sharpness=20.0`. Reference portraits require stricter quality (`reference_min_size=60`, `reference_min_sharpness=60.0`, `reference_max_pose=0.30`). Cross-scene identity matching uses cosine similarity with an uncertainty interval (`match_similarity=0.35`, `new_similarity=0.30`, `match_margin=0.08`) to avoid merging lookalikes or fragmenting one character.

2. **Frame Analysis (`process/`):**
   * **Model & image budget (`gpt-6-luna`, `reasoning="none"`, `max_edge=768`, `jpeg_quality=80`, `detail="high"`, `max_output_tokens=1200`, `store=False`):** Resizing to 768px at JPEG quality 80 keeps token cost low while preserving readable faces/objects for `detail="high"`. `validate_character_links` and a strict Pydantic schema reject hallucinated character IDs or invented dialogue when no transcript exists.
   * **Tiers:** **Standard** (default), **Flex** (`service_tier="flex"`, 50% off, `FLEX_TIMEOUT_SECONDS=900.0`, `FLEX_ATTEMPTS=5` with exponential backoff on `429`), and **Batch** (50% off, 24h window).

3. **Agentic MCP Bridge & Search (`postprocess/agent_search.py`, `postprocess/retrieval.py`):**
   * **Stateless Responses loop (`store=False`, `parallel_tool_calls=True`, `MAX_ROUNDS=8`, `MAX_CALLS=24`, `max_output_tokens=1600`):** `tool_choice="required"` on turn 0 prevents answering from priors without inspecting evidence; `parallel_tool_calls=True` lets the model issue up to 3 visual synonym queries in round 1 (1 round-trip instead of 3); on the final round (`turn == MAX_ROUNDS - 1`), `tool_choice="none"` forces a grounded answer from already-retrieved scenes instead of failing at the step limit.
   * **Why `neighbors=6` in `get_segment_context`:** Single-frame VLM descriptions are literal (e.g., *"leaning dramatically backward on a greenish paved surface"* in `scene_1859`) and do not contain film jargon (`"bullet time"`) or character names (`"Neo"`). When a keyword search lands on a nearby action beat (e.g., `scene_1852` or `scene_1854` with `"motion-blurred"` / `"rooftop"`), `neighbors=2` stopped 3 scenes short of `scene_1859`. Widening `neighbors` to `6` lets the agent inspect 13 surrounding scenes in a single call to pinpoint the climax.
   * **Lexical ranking (`search_video_segments`):** Strips generic query words (`scene`, `time`, `moment`, `video`, etc.), then matches whole tokens by English Snowball stem (see below). Scores rare stems higher via IDF (`1 / (1 + df)`), adds a `+0.5` bonus per match in `visual_summary`/`visible_actions`, and adds `+2.0` when the stemmed query phrase appears in order.
   * **Grounding & telemetry:** Every cited `scene_id` (both in `scene_ids` and inline in `text`) must exist in `evidence.by_id` and have been returned by a tool call (`seen` set) during that session. The strict JSON answer adds `found`; when `found` is false there must be no citations. Server-side validation checks premise overlap on cited scenes and gives the model one retry round with the rejection reason before failing. Per-round and request-total `input_tokens`, `output_tokens`, `cached_input_tokens`, and `estimated_cost_usd` (cache-aware at $0.01/M cached vs $0.10/M uncached input for GPT-6 Luna) are saved in `data/<video_id>/agent_requests/<request_id>.json`. The added `found` field and occasional retry add only a few output tokens per request on average.

#### English Snowball stemmer

`search_video_segments` is keyword search, not embeddings. Scene descriptions and the agent's queries rarely use the same inflection: a frame may say "People dodge incoming debris" or "Athletes run laps" while the question says "dodging" or "running". Exact string match misses those, and a raw substring match is worse in the other direction (`man` hits `woman`).

The retrieval code uses the English Snowball stemmer from the pure-Python package `snowballstemmer` (pinned in `requirements.txt`). Snowball is the same algorithm family as Porter, published by the Snowball project. It does not look words up in a dictionary and it does not download a model. For each whole token it returns one short stem. The query token and the scene token match only when those stems are equal. Stems are computed once per scene when the project evidence loads, and again once per query word at search time, then reused for IDF, ranking, and the phrase bonus.

What that buys:

- Verb and noun inflections line up. `dodge`, `dodges`, `dodged`, and `dodging` share a stem, as do `house`/`houses`, `bullet`/`bullets`, `run`/`running`, and `sit`/`sitting` (including the doubled consonant in `running` and `sitting`).
- Matching stays on whole tokens from the allowed text values (`visual_summary`, `setting`, `objects`, `subjects`, `visible_actions`, character actions, and dialogue only when `include_dialogue` is true). JSON field names such as `setting` or `visible_actions` are not searchable text, so a query that is only the word `setting` does not hit every analysed scene.
- Nearby but different words stay different. `car` does not match `care`, `hat` does not match `hate`, `dog` does not match `doge`, and `man` does not match `woman`. An earlier experiment that invented extra spellings (`car` + `e`, and so on) created those false hits; comparing one stem on both sides does not.

Examples, query against saved scene text:

| Query | Scene text | Match |
| --- | --- | --- |
| `dodging` | People dodge incoming debris | yes |
| `houses` | a house on the corner | yes |
| `running` | Athletes run laps | yes |
| `sitting` | Students sit quietly | yes |
| `man` | a woman in the kitchen | no |
| `car` | Drivers care for the vehicle | no |
| `setting` | (the word appears only as a JSON field name) | no |

Snowball is deliberately small, so some cases stay wrong and the agent is expected to try another wording. Irregulars do not collapse (`go` does not match `went`, `leaf` does not match `leaves`). A few unrelated words share a stem (`generator` and `generation`). It also cannot bridge a paraphrase with no shared stem (`bullet time` still needs the literal posture words, which is what `neighbors=6` and synonym queries are for).

The request includes the scene and source time from when typing began, so literal filtering does not change what "this room" refers to. Every tool stays inside the selected project. The agent can try synonyms and inspect summaries; this version has no vector index. Descriptions may not distinguish similar rooms, and sampled evidence can miss events. Search returns up to 10 best matches, even for requests for "all" scenes. Retrieval pages are capped at 10 scenes; additional pages and full context are requested only as needed. These results do not claim exhaustive coverage.

Structured results contain `kind`, `text`, `scene_ids`, and `found`. Scene results replace the literal text filter and drive the timeline and scene browser. Answers restore full scene access and expand the existing dock upward at the same width, moving the project picker with it. Known IDs in answer text become timestamped scene pills; clicking one seeks to its source scene. Provider text renders as inert text. The server rejects unknown or unretrieved scene IDs. Editing, clearing, or switching projects invalidates pending replies; clearing a request does not undo usage already incurred on the server.

The thinking orb, scene results, text answer, and error states have free previews under **Admin tools → Agentic search**. Live diagnostics show the model, reasoning setting, elapsed time, token counts, request counts, and tool trace. Each search allows at most eight model rounds, 24 tool calls, 1,600 output tokens per round, and bounded retrieved text. Two searches can run concurrently. Browsing, typing, previews, and the MCP tools themselves make no paid requests; Send does. Authentication, access, quota, and connection failures appear in the dock.

No dashboard Agent Builder setup or separate agent key is required. The Responses API handles model decisions, and Python supplies the tool loop. An existing `OPENAI_API_KEY` environment variable takes precedence over `.env`. If an older environment key is rejected while the file contains your valid key, stop the server, run `Remove-Item Env:OPENAI_API_KEY -ErrorAction SilentlyContinue` in that PowerShell terminal, and start the server again. This clears only that terminal's environment variable; Python then loads the file's key.

#### Agent evidence fields

All scene retrieval tools return only scene ID, start/end times, evidence availability, `visual_summary`, `setting`, `objects`, `subjects`, `visible_actions`, and character actions without identity data. Original dialogue and timestamps are searched and returned only with `include_dialogue=true`; the agent is instructed to enable it only when speech matters to the question. The default is false. This allowlist also applies to neighboring-scene context and keyword ranking: limitations, visible text, character/face IDs, appearance/emotion fields, and dialogue summaries cannot contribute matches or enter tool responses. Existing local MCP clients can omit the new flag; model tool schemas require an explicit boolean. Full saved analysis and local browser filtering are unchanged.

#### Live search activity

The search bar receives live events while the request runs: reading saved evidence, waiting for a model response, using a named evidence tool, reading its result, and checking scene references. The elapsed counter measures real waiting time. Tool calls and their results appear automatically in the search bar while it runs; expand a tool entry to inspect its arguments and how many scenes/characters it returned. The input is read-only, and activity, pause, clear, and send buttons are hidden until completion. After completion or failure, use **Activity** to reopen the retained history. This shows actual operations, not the model's private reasoning. Admin tools provides free previews for preparing, waiting, and tool-use states.

The browser requests `application/x-ndjson` from the existing search endpoint. Python flushes each activity event as a JSON line and ends with a result or error event; clients that request ordinary JSON retain the original response format. Clearing or switching projects aborts the browser stream and discards stale events. A disconnected browser stops further model rounds when the next event write detects the disconnect; a model request already in flight may still complete and incur usage.

#### Agent request history and cost

**Admin tools > Agentic search** and **Analytics** show each project's agent requests in place of the former character coverage panel. Rows show the question, timestamp, status, elapsed seconds, tool calls, distinct scenes supplied to the model, returned scene IDs, and estimated USD. Expand a question for each model round's latency/token counts/cost and each tool's duration/scene count. Tool scene counts include repeated reads; the request total deduplicates scene IDs. Returned counts include citations supplied in `scene_ids` for text answers.

Records are saved locally as `data/<video_id>/agent_requests/<request_id>.json`; `GET /api/videos/<video_id>/search-history` returns the newest 50, with `offset`/`limit` pagination (maximum 100). Only requests made after this update have records. Completed, failed, and detected-disconnected requests are retained. Preview states make no records or paid calls. Invalid requests rejected before execution are not recorded.

Prices use API-reported usage per model round and standard [GPT-6 Luna pricing](https://developers.openai.com/api/docs/models/gpt-6-luna), checked 2026-11-15, including cached input and long-context multipliers. Unknown models or missing usage display **Unrecorded**, with any known partial cost available in the breakdown. Estimates can differ from billing with regional/tier pricing. Model rounds carry the provider token cost; local evidence tools have no separate API fee. Request questions and measurements are persisted, without credentials or provider response bodies.

Scene-field access is unchanged pending a choice of the lightweight evidence profile. Suggested priority: IDs/times and visual-evidence availability always; visual summary, setting, objects, actions, dialogue, character IDs, then visible text. Retrieve limitations and detailed appearance/expression/emotion only when needed. Limitations matter for uncertain evidence, but need not be repeated in every compact summary.

#### Adjusting evidence budgets

Search evidence limits are local application settings, not an OpenAI account quota. Configure them in the repository's `.env` file:

```dotenv
OPENAI_SEARCH_MAX_TOOL_CHARS=45000
OPENAI_SEARCH_MAX_EVIDENCE_CHARS=180000
```

The first caps the JSON text from one tool result; the second caps the total retrieved text across the search. Both count characters, not tokens. For larger searches, for example, increase these to `90000` and `360000`; decrease them to read less evidence. Set positive integers and keep the total at least as large as the per-result limit. Restart Python after changes. Existing environment variables override `.env` values. Larger limits can increase input-token cost and latency because previous evidence is included in later model rounds. Separate limits on rounds, tool calls, output tokens, and elapsed time still apply. Budget errors report the measured amount and which evidence limit was exceeded.

### Future Option (#4): Hybrid Lexical + Local Semantic Embeddings

Currently, `search_video_segments` is purely lexical (stop-word filtering + English Snowball stems + IDF + action-field boost). A planned thesis extension is adding a `semantic_search_scenes` MCP tool backed by embeddings of `visual_summary + visible_actions`:

* **Pros:** Bridges conceptual gaps with zero keyword overlap (e.g., `"bullet time"` → `"leaning dramatically backward"`), often resolves queries in 1 hop with fewer agent rounds/tokens, and enables a direct thesis ablation comparing *pure lexical MCP* vs. *hybrid lexical + semantic MCP*.
* **Cons:** Requires an extra indexing step (local `sentence-transformers` model weights or OpenAI Embeddings API calls), index synchronization whenever `scenes_analysis.json` changes, additional vector-search dependencies in a currently pure-JSON retrieval module, and less transparent ranking than deterministic IDF scoring.

### Target: indexed, cross-video retrieval

Example question:

> Find the moment where someone puts a red bag on a table.

```mermaid
sequenceDiagram
    participant User
    participant React
    participant OpenAI as OpenAI Responses API
    participant MCP as Video MCP interface
    participant Retrieval as Retrieval service
    User->>React: Ask a question
    React->>OpenAI: Question and MCP configuration
    OpenAI->>MCP: search_video_segments
    MCP->>Retrieval: Search stored evidence
    Retrieval-->>MCP: Matching segments and timestamps
    MCP-->>OpenAI: Structured evidence
    opt More context is needed
        OpenAI->>MCP: get_segment_context
        MCP->>Retrieval: Read surrounding evidence
        Retrieval-->>MCP: Context
        MCP-->>OpenAI: Structured context
    end
    OpenAI-->>React: Grounded answer and source references
    React-->>User: Answer and playable timestamps
```

The diagram illustrates a possible future remote MCP deployment. The implemented local prototype sends questions from React to Python, which keeps the key server-side and bridges Responses function calls to local MCP tools. The frontend also uses ordinary backend endpoints for uploads, job progress, the video library, and playback.

The endpoint must implement MCP over a supported transport, such as Streamable HTTP. A regular REST endpoint alone is not an MCP server. See the [official remote MCP documentation](https://developers.openai.com/api/docs/guides/tools-connectors-mcp).

The current backend proxy can later use a secured remote MCP transport without moving credentials into React. Background ingestion requests are managed by the worker regardless of the chat request route.

### Initial MCP tools

| Tool | Purpose |
| --- | --- |
| `list_videos` | Discover available videos and metadata |
| `search_video_segments` | Search across videos with optional video and time filters |
| `get_segment_context` | Read surrounding transcript and visual observations |

Start with read-only retrieval tools. Upload and processing operations remain explicit application actions.

## Retrieval strategy

Combine:

- **Semantic search** for meaning, such as “someone arriving home.”
- **Keyword search** for exact names, phrases, and readable text.

Merge and rank results, remove redundant matches, and return a compact evidence set to the model. Retrieval should also work directly through the backend so its quality can be evaluated independently of agent behavior.

Each returned match includes:

```text
segment_id
video_id
start_time
end_time
visual_description
transcript_excerpt
```

The model uses retrieved evidence to construct its answer. React resolves video IDs and timestamps into playback controls and thumbnails. Answers should reference supporting segments and communicate when retrieved evidence is insufficient.

### Evidence boundaries

- A sampled frame establishes what was visible at that timestamp; it does not prove everything that happened between samples.
- Whole-video summaries need coverage across the video. Build scene/video summaries during ingestion or explicitly retrieve broad coverage rather than summarizing only a few search matches.
- Sparse frame sampling may miss brief events. Measure that tradeoff before choosing defaults.

## Core data records

| Record | Main contents |
| --- | --- |
| Video | ID, media location, metadata, and readiness state |
| Processing job | Video ID, stage, progress, errors, and retry information |
| Frame | Video ID, original timestamp, and image location |
| Visual observation | Frame reference, structured analysis, and analysis version |
| Transcript segment | Video ID, start/end times, and transcript text |
| Retrieval segment | Video ID, start/end times, combined searchable text, and source references |
| Embedding | Segment reference, vector, and embedding model/version |
| Batch run/item | Provider batch ID, stable request ID, processing status, and result/error references |

The relational schema will be finalized during the foundation phase. Media files belong in media storage; the database stores their locations and associated evidence.

## Development roadmap

| Phase | Work | Completion criterion |
| --- | --- | --- |
| 1. Foundation | Project structure, configuration, database, media storage, and persistent jobs | Register a video and resume a job after restart |
| 2. Extraction | Metadata inspection, audio extraction, and frame sampling | Inspect correctly timestamped audio and frames from one video |
| 3. Analysis | Transcription, structured visual analysis, validation, and retries | Store transcript and visual evidence for one short video |
| 4. Retrieval | Segment construction, embeddings, keyword/semantic search | Direct search returns relevant timestamped segments |
| 5. MCP and agent | Expose retrieval tools and connect the Responses API | The model searches and answers with valid source references |
| 6. React interface | Upload, progress, library, search/chat, and player | Upload a video, ask a question, and jump to the matching moment |
| 7. Scale and evaluation | Batch mode, sampling optimization, cost tracking, and benchmark queries | Measure retrieval quality, processing time, and cost per video |

During phases 1–4, exercise the pipeline through a CLI or basic API requests. Build the full interface once retrieval works reliably.

### First milestone

Process one short video end to end and return the correct timestamp for a natural-language query.

This milestone validates extraction, evidence storage, segmentation, and retrieval before introducing large batches and a full agent-driven interface.

## Evaluation for the diploma thesis

Prepare a small benchmark of videos and queries with manually identified relevant moments. Include spoken-content queries, visual-event queries, and questions requiring both modalities.

Compare:

1. Transcript-only retrieval.
2. Visual-description-only retrieval.
3. Combined transcript and visual retrieval.

Measure:

- Whether a relevant moment appears in the top results, using a defined timestamp tolerance.
- Whether generated answers are supported by their cited evidence.
- Retrieval and answer latency.
- Processing duration and cost per video or video minute.
- The effect of frame sampling, image resolution, segmentation, and analysis model choices.

## Scope

The initial system focuses on timestamped speech transcription, visual descriptions, semantic/keyword retrieval, and grounded answers with playback references.

Later extensions may include non-speech audio analysis, direct image embeddings, improved scene detection, optional inspection of original frames during question answering, object storage, and richer scene/video summaries.

## Running the project

### Preprocessing setup

Use Python 3.11 or 3.12. From the repository root on Windows:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

If `python` is unavailable, install Python first and reopen your terminal. If you created the environment using another Python executable, the commands below still use the project's `.venv` directly; activation is optional.

No OpenAI API key is needed for preprocessing. Speech recognition runs locally using [Faster-Whisper](https://github.com/SYSTRAN/faster-whisper). Its first run downloads the selected model from Hugging Face; subsequent runs use the model cache. Scene detection uses [PySceneDetect](https://www.scenedetect.com/docs/latest/api.html). Audio extraction uses installed FFmpeg when available, with an executable supplied by `imageio-ffmpeg` as a fallback.

### Run on a local video

```powershell
.\.venv\Scripts\python.exe -m preprocessing.process_video "D:\Videos\example.mp4"
```

This command copies the video into local storage. It is the same registration step the dashboard upload flow uses: `POST /api/videos` on the local `postprocess.serve` server also saves a video into `data/<video_id>/` for browser uploads.

The default transcription settings are the multilingual `small` model, CPU execution, INT8 computation, automatic language detection, and VAD enabled at a speech threshold of `0.35`. For a quicker first check, use `--model tiny`. English-only models such as `tiny.en` are optional; use multilingual models for Macedonian, Albanian, or other languages.

```powershell
# A faster initial check with explicit English recognition.
.\.venv\Scripts\python.exe -m preprocessing.process_video "D:\Videos\example.mp4" --model tiny.en --language en

# Include debug details and error tracebacks.
.\.venv\Scripts\python.exe -m preprocessing.process_video "D:\Videos\example.mp4" --debug

# Inspect scenes and frames without downloading a speech model.
.\.venv\Scripts\python.exe -m preprocessing.process_video "D:\Videos\example.mp4" --skip-transcription

# Optional GPU execution, after installing the required CUDA/cuDNN libraries.
.\.venv\Scripts\python.exe -m preprocessing.process_video "D:\Videos\example.mp4" --device cuda
```

GPU execution uses INT8, including support for older NVIDIA cards that do not support efficient FP16 inference. Your GTX 1050 Ti has 4 GB VRAM; start with `tiny`, `base`, or `small` and compare measured performance against CPU mode. An NVIDIA driver alone does not provide all required inference libraries. Follow [Faster-Whisper's GPU setup instructions](https://github.com/SYSTRAN/faster-whisper#gpu).

### Simple code structure

```text
preprocessing/
    __init__.py
    process_video.py          # CLI, pipeline stages, logging, and resume logic
    video.py                  # Metadata and audio extraction
    scenes.py                 # Cut detection and representative JPEGs
    faces.py                  # Local CPU face detection, character bank, and checkpoints
    transcription.py          # Local speech recognition and scene matching
    storage.py                # Source registration and JSON persistence
tests/                        # Unified Python test suite (preprocessing, process, postprocess)
requirements.txt
```

The functions can also be imported from a notebook or a future backend worker:

```python
from pathlib import Path
from preprocessing.process_video import process_video

output_folder = process_video(Path("example.mp4"), model_name="small")
```

### Where the results are saved

The default output root is the repository's `data/` folder, regardless of the current working directory. Each video has a SHA-256 content ID, so different videos with identical filenames do not collide and renamed copies can reuse results.

```text
data/<video_id>/
    source.mp4               # Original copy; other formats retain their extension
    manifest.json            # Metadata, settings, stage status, errors, and timings
    audio.wav                # Mono 16 kHz audio; absent for videos without audio
    transcript.json          # Full timestamped transcript, language, and status
    scenes.json              # Scene boundaries, frame references, and matched speech
    characters.json          # Anonymous character bank, embeddings, and frame checkpoints
    faces/
        character_001.jpg    # One clear aligned reference crop per character
    frames/
        scene_0001.jpg
        scene_0002.jpg
    processing.log           # Appended diagnostic log for processing attempts
```

Image paths inside `scenes.json` are relative to the video's output folder. Images are actual JPEG files, not embedded inside JSON. All timestamps use seconds relative to the beginning of the video timeline. `audio.wav` preserves delayed audio through leading silence.

Each scene currently has one midpoint frame. Scene text preserves each complete recognized utterance (a Whisper transcript segment). Each utterance is assigned once to the scene containing the largest total duration of its spoken words. Word timestamps are used internally to exclude silence gaps from this calculation, so a broad parent timestamp does not spread a sentence across unrelated scenes. Equal scores choose the earlier scene. If all overlapping words have zero-duration timestamps, their time points determine the scene.

`transcript_segment_ids` identify the complete utterances assigned to a scene, and `transcript_text` contains their full text. `scenes.json` has no word-by-word output. Detailed word timings remain in `transcript.json` for matching and debugging. This assigns a representative scene to each utterance: speech may begin before or continue after that scene, so use the full transcript timestamps when displaying subtitles or playing the entire utterance. Timing estimates can still be inaccurate; unusually long word timings are logged for inspection.

Example scene record:

```json
{
  "scene_id": "scene_0001",
  "start_time": 0.0,
  "end_time": 8.4,
  "start_frame": 0,
  "end_frame": 210,
  "frames": [
    {
      "timestamp": 4.16,
      "frame_number": 104,
      "path": "frames/scene_0001.jpg"
    }
  ],
  "transcript_segment_ids": ["transcript_0001"],
  "transcript_text": "Welcome. Today we will explore the city."
}
```

### Progress, debugging, and reruns

The console reports seven steps: registration, metadata inspection, scenes/frames, face matching, audio extraction, transcription, and transcript matching. Face matching reports detections, assigned faces, and bank size for every frame. Scene detection has a progress bar, frame extraction reports each saved image, and transcription reports the audio timestamp reached. `--debug` adds transcript text and diagnostic details. `processing.log` records pipeline events after source registration, including failures.

Run the same command to resume: completed stages are reused when their settings match and output files exist and are nonempty. Unreadable JSON results are rebuilt. Changing scene settings rebuilds scenes/frames; changing transcription settings reruns speech recognition. `--force` rebuilds every processing stage. A per-video lock prevents simultaneous preprocessing writes.

### Anonymous character matching

Face matching runs by default on CPU using [InsightFace buffalo_m](https://github.com/deepinsight/insightface/blob/master/python-package/docs/model_zoo.md): SCRFD-2.5GF detection and ArcFace ResNet50 recognition. First use downloads the official release archive (276 MB) to `models/faces/`, outside Git, and extracts only the detector and recognizer. The archive and individual model files are checked with pinned SHA-256 fingerprints and saved atomically. Subsequent runs work offline. InsightFace's code is MIT licensed; its supplied pretrained models are restricted to non-commercial research use. No GPU setup, training, or recognition API is required.

Each frame is processed in order. Faces that pass the matching quality checks are compared with the saved bank using cosine similarity. A strong, unambiguous match reuses `character_001` or another existing ID. A clearly different face only gets a new ID if it passes stricter reference checks, including a landmark-based pose check that excludes strong profiles. Each character keeps one reference crop and at most three confident, distinct embedding prototypes. Prototype updates also have to match the original anchor to limit identity drift. Intermediate similarities, competing matches, small faces, and blurry faces keep `character_id: null`; they do not create a bank entry. Two separate detections in the same frame cannot silently receive the same character ID. Similarity is a comparison score, not a probability that the identity is correct.

After building the bank, a second local pass revisits earlier faces against all known characters. It can link a face to a character first seen clearly later in the video, and revoke a provisional match if a later character makes it ambiguous. It never creates identities or adds prototypes from uncertain guesses. Query embeddings are checkpointed privately inside `characters.json`; only boxes, IDs, quality metadata, and matching results are attached to `scenes.json` and the analysis requests.

`characters.json` checkpoints the bank and completed frames after every image. It stores embeddings locally; embeddings and reference crops are never sent to OpenAI. Each frame in `scenes.json` also contains its `faces` list:

```json
{
  "face_id": "face_01",
  "character_id": "character_001",
  "bbox": [120, 80, 100, 140],
  "match_status": "matched",
  "similarity": 0.72,
  "sharpness": 180.0
}
```

`bbox` is `[x, y, width, height]` in original frame pixels. `face_id` is local to one frame; `character_id` is shared across this video's frames. Status is `new`, `matched`, `uncertain`, or `low_quality`; low-quality records include a reason. These are anonymous appearance groups, not verified real identities or character names.

Interrupted runs preserve IDs and reuse completed face work. Changing face settings, frame contents/order, or model/version fingerprints rebuilds the bank; IDs can then change. `--force` also resets it. Do not treat these IDs as permanent across different videos or rebuilt banks. `--skip-faces` clears the frame mappings for that run while retaining the previous bank on disk for a later normal run.

Defaults use a 640-by-640 detection input with confidence at least 0.6 and compare aligned embeddings from original-resolution frames. Matching requires a source-frame face side of at least 40 pixels and aligned grayscale Laplacian variance of at least 20; creating or updating a reference requires at least 60 pixels and variance 60, plus sufficiently balanced eye/nose landmarks. A best similarity of at least 0.35, with at least 0.08 separation from the next character, accepts a match; at most 0.30 permits a new character if reference quality is sufficient. Cosine similarity is an embedding score, not a confidence percentage. These are starting heuristics, not calibrated accuracy guarantees. Scores from the old SFace model cannot be reused as ArcFace thresholds. Profiles, lighting, occlusion, and appearance changes can cause missed faces, duplicate groups, or incorrect matches. A single midpoint frame also cannot enumerate everyone who appears throughout a scene. Evaluate a labeled sample for the thesis before treating character occurrence counts as complete.

Transcription settings include the result version, word-timestamp mode, and explicit VAD parameters. Changing the VAD threshold or using an older cache without explicit VAD parameters automatically triggers new transcription on the next normal run, while reusing frames and audio. Legacy transcripts without word timestamps are rejected by the matching function instead of spreading whole segments across scenes.

Use `--vad-threshold 0.35` to set speech sensitivity explicitly; lower thresholds retain more candidate speech and may also admit music or noise. `transcript.json` and the manifest record the applied VAD settings. Recognition is independent of visual scene cuts, so utterances can still span pauses and multiple cuts.

Use `--no-vad` to disable speech filtering while investigating missed dialogue. To compare runs without replacing your default outputs, supply a separate `--output-dir`, for example `--output-dir data/comparison-no-vad`. Disabling filtering can also admit music/noise and produce incorrect text; compare against the audio before choosing a default.

Videos without audio finish successfully with transcription marked as skipped. `--skip-transcription` marks a video with audio as partially processed; a later normal run completes transcription. Explicitly skipping transcription replaces the stored transcript with a skipped result, so use this flag for initial scene-only exploration.

| Option | Default | Purpose |
| --- | --- | --- |
| `--output-dir` | Repository `data/` | Change the output root |
| `--threshold` | `27.0` | Scene-cut sensitivity; lower values detect more changes |
| `--min-scene-seconds` | `0.6` | Minimum spacing between detected cuts |
| `--model` | `small` | Whisper model name or local model directory |
| `--device` | `cpu` | Select `cpu` or `cuda` |
| `--language` | Automatic | Set a language code such as `en` or `mk` |
| `--skip-transcription` | Off | Omit speech recognition |
| `--skip-faces` | Off | Omit local character matching |
| `--face-detection-score` | `0.6` | Minimum SCRFD detection confidence |
| `--face-min-size` | `40` | Minimum face side for matching in original pixels |
| `--face-min-sharpness` | `20` | Minimum aligned-face sharpness for matching |
| `--face-match-similarity` | `0.35` | Minimum accepted cosine similarity |
| `--face-new-similarity` | `0.30` | Maximum similarity for creating a new character |
| `--no-vad` | Off | Disable speech filtering to investigate missed dialogue |
| `--vad-threshold` | `0.35` | Speech detection threshold between 0 and 1; lower retains more candidate speech |
| `--force` | Off | Rebuild processing outputs |
| `--debug` | Off | More detailed logs and tracebacks |

### Run the tests

```powershell
.\.venv\Scripts\python.exe -m unittest tests.test_preprocessing -v
```

All preprocessing tests live in one file. They cover JSON persistence, source registration, utterance matching, pipeline recovery/logging, locking, character reuse, blurry/small faces, ambiguous matches, per-frame checkpoints, stale inputs, and verified model downloads. Media integration tests generate small videos and check real hard-cut detection, JPEG contents, no-cut/no-audio handling, delayed-audio alignment, and extracted WAV format. Speech and face models are mocked in automated tests so they do not download models or depend on GPU hardware; the Windows-specific GPU-library test is skipped on other operating systems.

### Current preprocessing limits

- Content-based scene detection identifies visual cuts, not narrative scenes or AI-understood events. Gradual fades and camera motion can need another detector or tuned thresholds.
- One representative frame can miss short actions within a scene.
- Frame-based timestamps assume constant frame rate. Variable-frame-rate footage can drift relative to audio; convert it to constant frame rate before using this baseline for precise timestamp evaluation.
- Speech recognition quality depends on language, audio quality, and model size. Check representative transcripts manually for the thesis evaluation.
- The output is local files and JSON. Browser uploads run the local pipeline; database ingestion and retrieval remain later phases.

## Structured frame analysis

This second stage reads existing `scenes.json`, frame JPEGs, `transcript.json`, and character mappings when available. It sends one optimized frame per request, including face labels and the scene's complete timestamped utterances when present. Labels identify the frame-local face and its anonymous character ID; no reference sheet or extra image is required. Original frames are preserved.

### Setup and credentials

Install the updated dependencies using the same environment:

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Add your key to `.env` in the repository root. For a fresh checkout, copy `.env.example` to `.env` first. Existing environment variables take precedence over `.env` values.

```dotenv
OPENAI_API_KEY=your_api_key_here
OPENAI_MODEL=gpt-6-luna
```

The API project needs billing enabled, available quota, and access to the selected model. No database, web server, GPU, or external image hosting is required for this stage. The script loads the key locally; it is excluded from Git and never included in request files or application logs.

### Run on the preprocessed trailer

Run from the repository root. Preprocess an input file once, then use the resulting project directory for analysis. The commands below use the included local trailer's content ID; replace it with the ID printed by preprocessing for another video. An existing project does not need the original input file or another preprocessing run. Use the appropriate project path if preprocessing used a different output root.

```powershell
# First registration only: skip if this video already has preprocessing results.
.\.venv\Scripts\python.exe -m preprocessing.process_video ".\Videos\Dune_ 3_Trailer.mp4"

# Use the registered project even after deleting Videos/.
$videoProject = ".\data\9547015fe8dbe1820bd79e7c0c300339ab350320fd8905df02d3aa3c2c1a1e8d"

# Prepare API images locally; no key or API requests are needed.
.\.venv\Scripts\python.exe -m process.analyze_frames $videoProject --dry-run

# Small paid pilot: analyze the first three frames immediately.
.\.venv\Scripts\python.exe -m process.analyze_frames $videoProject --mode immediate --limit 3

# Submit the remaining frames using the cheaper asynchronous Batch API.
.\.venv\Scripts\python.exe -m process.analyze_frames $videoProject --mode batch

# Flex immediate requests from the CLI (dashboard choice is in Admin → API processing).
.\.venv\Scripts\python.exe -m process.analyze_frames ".\Videos\Dune_ 3_Trailer.mp4" --mode immediate --service-tier flex

# Check the saved Batch jobs and import available terminal results.
.\.venv\Scripts\python.exe -m process.analyze_frames $videoProject --mode collect
```

Batch mode submits and exits; it does not hold your terminal open for up to 24 hours. Repeat `--mode collect` later. A Batch's output is imported when it completes, fails, expires, or is cancelled; partial successes are preserved. `collect` reads the saved request selection/settings, so it also works if preprocessing files changed after submission.

Running the original Batch command again checks the existing jobs instead of submitting duplicates. After collecting failed items, run `--mode batch` again to retry those items. Completed and refused results are reused. An existing pending job must be collected before switching modes or changing the request selection/settings.

### Simple code structure

```text
process/
    __init__.py
    analyze_frames.py        # CLI, evidence preparation, cache, results, and recovery
    images.py                # Optimized JPEG copies with scaled face boxes and labels
    schema.py                # Pydantic response contract and grounded analysis prompt
    openai_client.py         # Requests, response validation, usage, and Batch submission
tests/                       # Unified Python test suite (see tests/test_process.py)
.env.example                 # Committed credential template
.env                         # Your local key; ignored by Git
```

The pipeline function can also be imported by a future worker. It uses the same request format, response schema, and cache in both execution modes.

### Response contract and evidence

OpenAI [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) enforce the required fields and reject extra fields. The program validates the response again before saving usable analysis, including face/character pairings and IDs referenced in visual prose. All fields are required; unknown values use `null` and absent observations use empty arrays. Up to six individually distinguishable people go in `characters`; `subjects` describes crowds and salient non-person subjects. Each character has at most three actions, without repeating them at scene level.

Illustrative model response:

```json
{
  "visual_summary": "character_001 stands beside a vehicle on a desert road.",
  "setting": "Desert roadside",
  "characters": [
    {
      "face_id": "face_01",
      "character_id": "character_001",
      "appearance": "Wearing a dark jacket and backpack",
      "facial_expression": "Furrowed brow and tightly pressed lips",
      "apparent_emotion": "Appears tense",
      "actions": ["Standing beside the vehicle"]
    }
  ],
  "subjects": [],
  "objects": ["Vehicle", "Backpack"],
  "visible_actions": [],
  "visible_text": [],
  "dialogue_summary": null,
  "limitations": []
}
```

Visual observations must come from the image. Dialogue context may extend beyond the scene and may be spoken off-screen; it cannot identify the pictured speaker or prove that an event is visible. A single image cannot establish a sequence of actions. Schema validity does not guarantee factual accuracy; review representative outputs for the thesis evaluation.

OpenAI describes supplied identities rather than assigning them. Unknown detected faces use their supplied `face_id` with a null character ID. People without a detected face use null IDs. Expressions describe visible cues; apparent emotions are tentative interpretations supported by expression or posture and remain null when unclear. The pipeline does not infer inner thoughts or diagnoses. Application-added labels must not appear in `visible_text`.

Python attaches the video/scene IDs, source frame path/timestamp, scene interval, face mappings, original speech text/timestamps, requested/returned model, request settings, schema/prompt versions, response ID, and token usage. Successful records also get deterministic `retrieval_text` containing character IDs, appearance, expression, apparent emotion, actions, limitations, and the complete original dialogue. Retrieval text marks emotions as interpretations. Search embeddings are a later stage; this script does not create a search index.

### Saved files

```text
data/<video_id>/analysis/
    optimized_frames/        # Labeled JPEG copies; original frames stay in frames/
    preview.json             # Local dry-run metadata and response schema
    manifest.json            # Current selection and persistent Batch jobs
    results/<request_id>.json # Validated outcomes and attempt/usage history
    batches/
        <submission_id>.input.jsonl
        <submission_id>.output.jsonl
        <submission_id>.error.jsonl
    scenes_analysis.json     # Current frame results, retrieval text, and usage summary
    analysis.log             # Appended progress and diagnostics
```

`scenes_analysis.json` contains a `frames` array mapped to original scene IDs. Failed, refused, and pending frames have no usable analysis/retrieval text. A limited pilot produces a limited snapshot; a subsequent full run includes all selected frames while reusing cached pilot results.

### Optimization, logging, and recovery

Defaults are `gpt-6-luna`, reasoning `none`, a 768-pixel longest edge, JPEG quality 80, image detail `high`, and a 1,200-token output ceiling. Aspect ratio is preserved and small images are not upscaled. Benchmark 512/768/1024-pixel frames and `none` versus `low` reasoning before choosing thesis settings. File compression reduces upload size; image token usage depends on model-specific processing, resolution, and detail. See the [official vision guide](https://developers.openai.com/api/docs/guides/images-vision).

| Option | Default | Purpose |
| --- | --- | --- |
| `--mode` | `batch` | Submit/check Batch jobs, analyze immediately, or collect saved jobs |
| `--service-tier` | `standard` | For `--mode immediate` only: `standard` or `flex` (Flex rejects Batch/collect) |
| `--model` | `.env` value or `gpt-6-luna` | Select a model supporting this request contract |
| `--reasoning` | `none` | Set effort explicitly instead of Luna's medium default |
| `--max-edge` | `768` | Longest edge of the API image |
| `--jpeg-quality` | `80` | JPEG encoding quality, 1-95 |
| `--detail` | `high` | Model-specific image detail level |
| `--max-output-tokens` | `1200` | Total output ceiling, including reasoning tokens |
| `--limit` | All frames | Process the first N frames for a pilot |
| `--dry-run` | Off | Prepare locally without connecting to OpenAI |
| `--force` | Off | Re-request cached/refused frames; incurs fresh API usage |
| `--data-dir` | Repository `data/` | Locate preprocessing output for a video file |
| `--debug` | Off | Application diagnostics; SDK request logging stays disabled |

Console and file logs report preparation, resolutions, dialogue presence, cache reuse, submissions, Batch counts/status, outcomes, token usage, and estimated cost. Immediate requests have bounded SDK retries; authentication, access, invalid configuration, and quota errors stop further requests. A refusal is stored without repeatedly paying to request it again. Incomplete or invalid responses remain failed; increase the output ceiling or inspect settings before retrying recurring failures.

The cache ID includes image contents, face mappings, dialogue and timestamps, model, image settings, prompt/schema, and token ceiling. Results are saved atomically. A per-video file lock prevents simultaneous runs from submitting the same work. Batch inputs are streamed into files limited to 1,000 requests and 100 MB each, below the [provider limits](https://developers.openai.com/api/docs/guides/batch). Images use embedded data URLs, so public hosting is unnecessary.

Schema/prompt version 2 adds character observations. Earlier paid results remain readable with an empty character list, including when collecting older Batch jobs. A new analysis run requests the richer schema and is charged for fresh requests. A dry run only writes the preview and optimized images; it leaves existing analysis results and their combined snapshot intact.

Batch creation disables automatic retries and records a submission marker before sending. If a connection fails after submission, the next run searches existing jobs by that marker. If acceptance cannot be confirmed, it stops to avoid a duplicate charge. To recover manually, check the OpenAI Batch dashboard: set the matching job's `batch_id` in `analysis/manifest.json` if it exists, or set its `status` back to `prepared` only after confirming no job was accepted. Keep the `submission_id` and input file references intact.

Cost estimates use GPT-6 Luna Standard rates verified on November 19, 2026: input $0.10, cached input $0.01, cache writes $0.125, and output $0.50 per million tokens. Recorded attempts with mode `batch` or `flex` are estimated at half those Standard rates. Reasoning tokens are already included in reported output usage. The summary totals recorded attempts for the currently selected request IDs, including known usage from failed responses. Older configurations remain on disk but are excluded from that snapshot. Missing usage or another model's rates are marked as unpriced. Estimates exclude regional premiums, uncertain/lost responses, and later embedding charges; use the billing dashboard for actual totals. See [Luna pricing](https://developers.openai.com/api/docs/models/gpt-6-luna).

Exit codes: `0` for a successful dry run, completed analysis, or pending submission; `2` for a snapshot containing failed/refused frames; `1` for a fatal error; `130` for interruption.

### Tests

```powershell
.\.venv\Scripts\python.exe -m unittest discover -v
```

Equivalent explicit discovery from the repository root:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -t . -s tests -p "test_*.py" -v
```

Frame-analysis tests use real temporary JPEG/JSON files and mocked provider responses. They cover image sizing, source preservation, dialogue attribution, strict output validation, refusals/incomplete responses, cache invalidation, usage accounting, retries, Batch file limits, out-of-order imports, expired partial jobs, submission recovery, and concurrency protection. They never require a key, paid request, or GPU.

## Local scene workspace

`postprocess/` contains a desktop React/TypeScript workspace for saved results. The video fills a rounded canvas. Navigation sits at the top-left. Separate animated scene, character, and dialogue cards sit at the top-right; hover or focus the stack to reveal additional evidence cards below them, or pin details to keep them open. The scrollable thumbnail timeline runs along the bottom of the screen, outside the rounded video frame. Browsing makes no paid API requests.

Build the frontend, then start the local Python server from the repository root:

```powershell
npm --prefix postprocess/ui ci
npm --prefix postprocess/ui run build
.\.venv\Scripts\python.exe -m postprocess.serve
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000). Stop with `Ctrl+C`. Rebuild and refresh after frontend changes. Python code changes require a server restart. For live development, run `npm --prefix postprocess/ui run dev` in a second terminal while Python stays on port 8000.

- **Player:** centered controls float above the timeline, over the video: play/pause, time, audio, a single saved-frame toggle, and search. Saved-frame mode pauses playback, matches the video's size and fill/fit presentation, and always shows detected face boxes. The video remains one mounted media element. Space toggles play/pause outside editable fields.
- **Search:** type in the player or press `/`. Matching scenes filter the timeline and scene list, with animated entry/removal. Searches match saved dialogue, summaries, objects, actions, visible text, limitations, settings, and character descriptions/IDs. Matches are highlighted in text, including the top-right card and thumbnail excerpts. Clear the field or press `Escape` in it to restore scenes.
- **Timeline:** 160x72px thumbnails show scene labels and readable timestamps and scroll horizontally, including for long videos. Click to seek, drag across thumbnails to scrub, or use the mouse wheel/trackpad to scroll. Playback follows only the visible timeline in order, skipping hidden source ranges and stopping after the last visible scene. The player time counter uses the combined visible duration; there is no second seek slider. Double-click a thumbnail to highlight and loop that scene; click a different scene to clear the loop and continue normal timeline playback. No-result searches pause playback. There is no separate dot/time-capsule row.
- **Scenes:** the grid tool opens a compact scene list beside its button. Category and character filters apply to both this list and the timeline. Browsing or scrolling the list never changes playback until a scene is selected.
- **Scene details:** hover or focus the top-right scene card to reveal available setting, objects, actions, visible text, limitations, people, and raw data. Empty sections are omitted. There is no duplicate evidence button or panel.
- **Characters:** avatars use saved references, or actual frame crops for unidentified detections. Clicking a face or character filters appearances. Boxes describe saved frames, not live tracking; sampled scene evidence cannot identify a visible speaker from dialogue alone.
- **Analytics:** compact snapshot statistics and per-project agent request history sit beside processing diagnostics: saved per-stage durations, input/output tokens, recorded attempts, estimated API cost, and the span between first and last API result records. The face chart has been removed. Missing measurements display as unrecorded. The recording span is not per-request latency or queue wait; these were not saved.

The project pill selects and renames a registered local video without shifting the canvas. Adding a video with + turns the pill into a live upload/processing bar for scene, character, voice, and context work. The dropdown stays a compact list, with the next stage action beside eligible project titles. Every stage requires its own click, including Send to API. Completed analysis loads automatically, and interrupted jobs can resume from saved work. Theme tokens, radii, layout, highlights, and animations live in `postprocess/ui/src/index.css`. Desktop browser checks cover 1280x720, 1440x900, and 1920x1080, plus a 700-scene search/scrolling scenario.

Playback reads the registered source in `data/<video_id>/` with byte-range seeking. Browser codec support applies. Uploads save the source, and each explicit stage action launches only its corresponding CLI stage; ordinary browsing makes no provider requests. Agentic search uses local MCP evidence tools; embeddings and cross-video retrieval remain later work.

See [the viewer documentation](postprocess/README.md) for source structure and validation.

The viewer uses bundled Poppins fonts and shared CSS tokens for type, neutral surfaces, spacing, icons, and rounding.
