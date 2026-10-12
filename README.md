# Video Context Understanding

An AI-powered video understanding and retrieval system that combines timestamped transcripts and visual analysis to support semantic search and evidence-grounded answers about video content.

This research project is being developed as a diploma thesis. Users will be able to upload videos, search for moments using natural language, ask questions, and play the supporting video segments at their original timestamps.

## Project status

The local preprocessing pipeline is implemented: video registration, hard-cut scene detection, representative frame extraction, audio extraction, local speech transcription, and matching speech to scenes. The frontend, database, visual AI analysis, retrieval, and MCP integration below remain planned.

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
| Python backend | Video management, processing jobs, metadata, media access, and retrieval |
| Background worker | Audio/frame extraction, transcription, visual analysis, segmentation, and indexing |
| Media storage | Original videos, extracted audio, selected frames, and thumbnails |
| Database and search index | Metadata, transcripts, visual observations, segments, embeddings, and job state |
| MCP interface | Expose retrieval functions as tools for the AI |
| OpenAI APIs | Visual analysis, embeddings if selected, and answers based on retrieved evidence |

### Proposed stack

| Layer | Initial choice |
| --- | --- |
| Frontend | React and TypeScript |
| Backend | Python and FastAPI |
| Media processing | FFmpeg |
| Database | PostgreSQL with pgvector and keyword search |
| Media storage | Local filesystem initially; object storage can be added later |
| Processing | Separate worker process backed by persistent database jobs |
| Agent integration | OpenAI Responses API with remote MCP tools |

The backend, worker, and MCP interface share a Python codebase. REST endpoints and MCP tools call the same retrieval services. Processing runs outside browser requests and continues when the browser closes.

These are baseline technology choices. Transcription and embedding providers, models, sampling settings, and segmentation parameters will be selected through evaluation.

## Video ingestion flow

```mermaid
flowchart TD
    A[Upload video] --> B[Store original and create job]
    B --> C[Inspect video metadata]
    C --> D[Extract audio]
    C --> E[Select and extract frames]
    D --> F[Timestamped transcription]
    E --> G[Structured visual analysis]
    F --> H[Build timestamped segments]
    G --> H
    H --> I[Generate embeddings and update indexes]
    I --> J[Video becomes searchable]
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

Store segment text and embeddings alongside keyword-searchable content and timestamps. Initially, visual semantic search uses embeddings of generated visual descriptions. Direct image embeddings can be evaluated later.

## Processing many frames

Support two modes using the same validated result schema:

| Mode | Behavior | Intended use |
| --- | --- | --- |
| Immediate | Process a bounded number of requests concurrently and save each completed result | Development and small videos |
| Batch | Submit an asynchronous batch, persist its ID, and import results when available | Larger, cost-sensitive ingestion jobs |

OpenAI's Batch API currently offers a 50% discount compared with synchronous requests and a 24-hour processing window for supported requests. Batch outputs must be matched by `custom_id`, because output order can differ from input order. See the [official Batch API documentation](https://developers.openai.com/api/docs/guides/batch).

```text
Prepare requests with stable IDs
    -> Submit batch and save batch ID
    -> Worker checks batch status periodically
    -> Download and validate results
    -> Save successes and retry failed items
    -> Build segments and embeddings
```

The worker does not keep thousands of individual requests waiting in memory. Progress and identifiers are stored in the database so processing can resume after a restart.

Submitting multiple requests in a batch and including multiple images in one request are separate decisions. Small groups of nearby frames may improve temporal context; evaluate this while preserving frame IDs in the returned observations.

### Recovery and reproducibility

- Persist progress at each processing stage.
- Save successful analysis results before retrying failures.
- Make result imports idempotent so retries do not create duplicate evidence.
- Record model, prompt, and processing configuration versions.
- Track usage, estimated cost, failures, and processing duration.
- Keep ingestion state separate from search readiness; failed or incomplete processing should be visible in the UI.

## Search and question-answering flow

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

For the research prototype, React calls the OpenAI Responses API directly and supplies the exposed MCP endpoint. OpenAI calls the remote MCP tools. The frontend also uses ordinary backend endpoints for uploads, job progress, the video library, and playback.

The endpoint must implement MCP over a supported transport, such as Streamable HTTP. A regular REST endpoint alone is not an MCP server. See the [official remote MCP documentation](https://developers.openai.com/api/docs/guides/tools-connectors-mcp).

A backend proxy for OpenAI requests can be added for a deployed application without changing the retrieval services or tool contracts. Background ingestion requests are managed by the worker regardless of the chat request route.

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

This command copies the video into local storage. It is the registration step that the future upload API will reuse; there is no web upload endpoint yet.

The default transcription settings are the multilingual `small` model, CPU execution, INT8 computation, and automatic language detection. For a quicker first check, use `--model tiny`. English-only models such as `tiny.en` are optional; use multilingual models for Macedonian, Albanian, or other languages.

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
    transcription.py          # Local speech recognition and scene matching
    storage.py                # Source registration and JSON persistence
    test_preprocessing.py     # All automated preprocessing tests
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

The console reports registration, metadata inspection, scene/frame processing, audio extraction, transcription, and scene matching. Scene detection has a progress bar, frame extraction reports each saved image, and transcription reports the audio timestamp reached. `--debug` adds transcript text and diagnostic details. `processing.log` records pipeline events after source registration, including failures.

Run the same command to resume: completed stages are reused when their settings match and output files exist and are nonempty. Unreadable JSON results are rebuilt. Changing scene settings rebuilds scenes/frames; changing transcription settings reruns speech recognition. `--force` rebuilds every processing stage. Run only one process per video output folder at a time.

Transcription settings include the result version and word-timestamp mode. Existing results from the earlier segment-only implementation automatically trigger new transcription on the next normal run, while reusing frames and audio. Legacy transcripts without word timestamps are rejected by the matching function instead of spreading whole segments across scenes.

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
| `--skip-transcription` | Off | Process scenes and audio only |
| `--no-vad` | Off | Disable speech filtering to investigate missed dialogue |
| `--force` | Off | Rebuild processing outputs |
| `--debug` | Off | More detailed logs and tracebacks |

### Run the tests

```powershell
.\.venv\Scripts\python.exe -m unittest preprocessing.test_preprocessing -v
```

All 37 tests live in one file. They cover JSON persistence, source registration, complete-utterance assignment at scene boundaries, long parent segments, exclusion of silence from matching, pipeline outputs/logging, configuration changes, recovery, reruns, legacy-cache migration, and invalid inputs. Media integration tests generate small videos and check real hard-cut detection, JPEG contents, no-cut/no-audio handling, delayed-audio alignment, and extracted WAV format. Speech recognition is mocked in automated tests so they do not download models or depend on GPU hardware; the Windows-specific GPU-library test is skipped on other operating systems.

### Current preprocessing limits

- Content-based scene detection identifies visual cuts, not narrative scenes or AI-understood events. Gradual fades and camera motion can need another detector or tuned thresholds.
- One representative frame can miss short actions within a scene.
- Frame-based timestamps assume constant frame rate. Variable-frame-rate footage can drift relative to audio; convert it to constant frame rate before using this baseline for precise timestamp evaluation.
- Speech recognition quality depends on language, audio quality, and model size. Check representative transcripts manually for the thesis evaluation.
- The output is local files and JSON. Database ingestion, browser uploads, visual AI descriptions, and retrieval will be added in later phases.
