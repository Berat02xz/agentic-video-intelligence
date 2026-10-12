/* Read-only viewer for existing pipeline outputs. No API calls or build tools. */
"use strict";

const ui = Object.fromEntries([
  "video", "reload", "search", "character", "status", "labeled", "reset",
  "message", "summary", "characters", "count", "json-link", "empty", "frames",
].map(id => [id, document.getElementById(id)]));

const state = { videos: [], videoId: null, frames: [], references: new Map(), counts: new Map() };
let controller = null;
let searchTimer = null;
// Reuse one video decoder across all cards. The source is loaded only on interaction.
const preview = { player: null, active: null, serial: 0, tick: null };

// Saved text is always inserted as text, never interpreted as HTML.
function element(tag, text = "", className = "") {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function objects(value) {
  return Array.isArray(value) ? value.filter(item => item && typeof item === "object") : [];
}

function message(text, error = false) {
  ui.message.textContent = text;
  ui.message.classList.toggle("error", error);
}

function time(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return "?";
  const centiseconds = Math.round(value * 100);
  const minutes = Math.floor(centiseconds / 6000);
  const seconds = (centiseconds % 6000 / 100).toFixed(2).padStart(5, "0");
  return `${String(minutes).padStart(2, "0")}:${seconds}`;
}

function dataUrl(path) {
  if (typeof path !== "string" || /[:\\]/.test(path)) return null;
  const parts = path.split("/");
  if (parts.some(part => !part || part === "." || part === "..")) return null;
  return `/data/${encodeURIComponent(state.videoId)}/${parts.map(encodeURIComponent).join("/")}`;
}

function stopPreview(releaseSource = false) {
  preview.serial += 1;
  cancelAnimationFrame(preview.tick);
  if (preview.player) {
    preview.player.pause();
    preview.player.muted = true;
    preview.player.remove();
    if (releaseSource) {
      preview.player.removeAttribute("src");
      preview.player.load();
    }
  }
  if (preview.active) {
    preview.active.play.textContent = "Play scene";
    preview.active.play.setAttribute("aria-pressed", "false");
    preview.active.audio.textContent = "Audio off";
    preview.active.audio.setAttribute("aria-pressed", "false");
  }
  preview.active = null;
}

function checkPreviewEnd() {
  const active = preview.active;
  if (!active) return;
  if (preview.player.currentTime >= active.end || preview.player.ended) {
    stopPreview();
    return;
  }
  preview.tick = requestAnimationFrame(checkPreviewEnd);
}

function previewPlayer() {
  if (preview.player) return preview.player;
  const player = element("video", "", "scene-video");
  player.preload = "none";
  player.muted = true;
  player.playsInline = true;
  player.setAttribute("aria-label", "Scene video preview");
  player.addEventListener("ended", () => stopPreview());
  player.addEventListener("timeupdate", () => {
    if (preview.active && player.currentTime >= preview.active.end) stopPreview();
  });
  player.addEventListener("loadedmetadata", () => {
    const active = preview.active;
    if (!active) return;
    if (active.start >= player.duration) {
      active.note.textContent = "Scene time is outside the source video.";
      stopPreview();
    } else {
      active.end = Math.min(active.end, player.duration);
      player.currentTime = active.start;
    }
  });
  player.addEventListener("error", () => {
    if (preview.active) {
      preview.active.note.textContent = "Video unavailable or unsupported by this browser. Try an MP4 with H.264/AAC.";
      stopPreview(true);
    }
  });
  preview.player = player;
  return player;
}

function playPreview(context, { pinned = false, audible = false } = {}) {
  const player = previewPlayer();
  if (preview.active !== context) {
    stopPreview();
    preview.active = context;
    context.viewport.append(player);
    if (player.getAttribute("src") !== context.url) player.src = context.url;
    // Before metadata arrives, currentTime sets the requested initial playback position.
    player.currentTime = context.start;
    context.note.textContent = "";
  }
  context.pinned = pinned;
  player.muted = !audible;
  context.play.textContent = pinned ? "Stop scene" : "Play scene";
  context.play.setAttribute("aria-pressed", String(pinned));
  context.audio.textContent = audible ? "Audio on" : "Audio off";
  context.audio.setAttribute("aria-pressed", String(audible));
  const serial = ++preview.serial;
  // Call directly from the button event so audible playback has a user gesture.
  player.play().then(() => {
    if (serial !== preview.serial) return;
    cancelAnimationFrame(preview.tick);
    checkPreviewEnd();
  }).catch(error => {
    if (serial !== preview.serial || error.name === "AbortError") return;
    context.note.textContent = "Playback could not start. Click Play scene, or check the video format.";
    stopPreview();
  });
}

function frameMedia(image, source) {
  const container = element("div", "", "frame-media");
  const viewport = element("div", "", "frame-viewport");
  viewport.append(image);
  const controls = element("div", "", "preview-controls");
  const play = element("button", "Play scene");
  const audio = element("button", "Audio off");
  for (const button of [play, audio]) {
    button.type = "button";
    button.setAttribute("aria-pressed", "false");
  }
  audio.setAttribute("aria-label", "Toggle scene audio");
  const note = element("span", "", "preview-note");
  note.setAttribute("role", "status");
  const selected = state.videos.find(video => video.video_id === state.videoId);
  const url = dataUrl(selected?.source_path);
  const start = source.scene_start_time;
  const end = source.scene_end_time;
  const valid = Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start;
  play.disabled = audio.disabled = !url || !valid;
  if (!url) note.textContent = "Original video unavailable.";
  else if (!valid) note.textContent = "Scene timestamps unavailable.";
  const context = { viewport, play, audio, note, url, start, end, pinned: false };
  container.addEventListener("pointerenter", event => {
    if (event.pointerType === "touch" || play.disabled || preview.active?.pinned) return;
    playPreview(context);
  });
  container.addEventListener("pointerleave", () => {
    if (preview.active === context && !context.pinned) stopPreview();
  });
  play.addEventListener("click", () => {
    if (preview.active === context && context.pinned) stopPreview();
    else playPreview(context, { pinned: true, audible: preview.active === context && !preview.player.muted });
  });
  audio.addEventListener("click", () => {
    const audible = preview.active !== context || preview.player.muted;
    playPreview(context, { pinned: true, audible });
  });
  controls.append(play, audio, note);
  container.append(viewport, controls);
  return container;
}

async function readJson(url, signal, optional = false) {
  const response = await fetch(url, { cache: "no-store", signal });
  if (optional && response.status === 404) return null;
  if (!response.ok) throw new Error(`Could not load ${url} (HTTP ${response.status}).`);
  return response.json();
}

function prepareFrames(records) {
  if (!Array.isArray(records)) throw new Error("scenes_analysis.json must contain a frames array.");
  return records.map((record, index) => {
    if (!record || !record.source || typeof record.source !== "object") {
      throw new Error(`Frame ${index + 1} has no source metadata.`);
    }
    const faces = objects(record.source.faces);
    const characters = objects(record.analysis?.characters);
    const ids = [...new Set([...faces, ...characters].map(person => person.character_id).filter(Boolean))].sort();
    const dialogue = objects(record.source.dialogue_context);
    return {
      record, faces, characters, ids, dialogue,
      unknown: [...faces, ...characters].some(person => !person.character_id),
      text: [record.source.scene_id, ids.join(" "), JSON.stringify(record.analysis || {}),
             dialogue.map(segment => segment.text).join(" ")].join(" ").toLowerCase(),
    };
  }).sort((a, b) => (a.record.source.frame_timestamp || 0) - (b.record.source.frame_timestamp || 0));
}

async function loadVideo() {
  stopPreview(true);
  controller?.abort();
  const current = new AbortController();
  controller = current;
  state.videoId = ui.video.value;
  state.frames = [];
  state.references.clear();
  state.counts.clear();
  ui.frames.replaceChildren();
  ui.characters.replaceChildren();
  ui.summary.textContent = "";
  ui.count.textContent = "";
  ui.empty.hidden = true;
  ui["json-link"].hidden = true;
  ui.reload.disabled = true;
  message("Loading saved analysis…");
  try {
    const video = state.videos.find(item => item.video_id === state.videoId);
    const [document, registry] = await Promise.all([
      readJson(dataUrl("analysis/scenes_analysis.json"), current.signal),
      video?.has_characters ? readJson(dataUrl("characters.json"), current.signal, true) : Promise.resolve(null),
    ]);
    if (current !== controller) return;
    state.frames = prepareFrames(document.frames);
    for (const character of objects(registry?.characters)) {
      state.references.set(character.character_id, character.reference_path);
    }
    for (const frame of state.frames) {
      for (const id of frame.ids) state.counts.set(id, (state.counts.get(id) || 0) + 1);
    }
    populateCharacters();
    const statuses = state.frames.reduce((counts, frame) => {
      const status = frame.record.status || "unknown";
      counts[status] = (counts[status] || 0) + 1;
      return counts;
    }, {});
    const summary = [
      `${state.frames.length} saved frames`,
      Object.entries(statuses).map(([status, count]) => `${count} ${status}`).join(" · "),
      `${state.counts.size} character IDs`,
    ];
    const cost = document.summary?.known_estimated_cost_usd;
    if (typeof cost === "number") summary.push(`Recorded API estimate: $${cost.toFixed(4)}`);
    if (document.updated_at) summary.push(`Saved: ${new Date(document.updated_at).toLocaleString()}`);
    ui.summary.textContent = summary.join(" | ");
    ui["json-link"].href = dataUrl("analysis/scenes_analysis.json");
    ui["json-link"].hidden = false;
    message("Loaded. Character IDs come from the saved snapshot; emotions are interpretations.");
    render();
  } catch (error) {
    if (error.name !== "AbortError") {
      message(`${error.message} Run frame analysis to create a valid scenes_analysis.json, then reload.`, true);
    }
  } finally {
    if (current === controller) ui.reload.disabled = false;
  }
}

async function loadVideos() {
  ui.reload.disabled = true;
  message("Finding saved videos…");
  try {
    const previous = ui.video.value;
    const document = await readJson("/api/videos");
    state.videos = objects(document.videos);
    ui.video.replaceChildren();
    for (const video of state.videos) {
      const option = element("option", video.title);
      option.value = video.video_id;
      ui.video.append(option);
    }
    if (!state.videos.length) {
      stopPreview(true);
      controller?.abort();
      state.frames = [];
      state.counts.clear();
      state.references.clear();
      ui.frames.replaceChildren();
      ui.characters.replaceChildren();
      ui.summary.textContent = "";
      ui.count.textContent = "";
      ui["json-link"].hidden = true;
      ui.empty.hidden = true;
      ui.video.append(element("option", "No saved analysis found"));
      ui.video.disabled = true;
      message("No scenes_analysis.json found. Run preprocessing and frame analysis, then click Reload data.");
      return;
    }
    ui.video.disabled = false;
    if (state.videos.some(video => video.video_id === previous)) ui.video.value = previous;
    await loadVideo();
  } catch (error) {
    message(`${error.message} Start the viewer with python -m postprocess.serve.`, true);
  } finally {
    ui.reload.disabled = false;
  }
}

function populateCharacters() {
  const previous = ui.character.value;
  ui.character.replaceChildren(element("option", "All characters"));
  ui.character.firstChild.value = "";
  for (const [id, count] of [...state.counts].sort(([a], [b]) => a.localeCompare(b))) {
    const option = element("option", `${id} (${count} frames)`);
    option.value = id;
    ui.character.append(option);
  }
  const unknown = state.frames.filter(frame => frame.unknown).length;
  if (unknown) {
    const option = element("option", `Unidentified people (${unknown} frames)`);
    option.value = "unknown";
    ui.character.append(option);
  }
  if ([...ui.character.options].some(option => option.value === previous)) ui.character.value = previous;
}

function selectCharacter(id) {
  ui.character.value = ui.character.value === id ? "" : id;
  render();
}

function renderReferences() {
  ui.characters.replaceChildren();
  for (const [id, count] of [...state.counts].sort(([a], [b]) => a.localeCompare(b))) {
    const button = element("button", "", "character-reference");
    button.type = "button";
    button.classList.toggle("active", ui.character.value === id);
    button.setAttribute("aria-pressed", String(ui.character.value === id));
    const path = dataUrl(state.references.get(id));
    if (path) {
      const image = element("img");
      image.src = path;
      image.alt = `Reference for ${id}`;
      image.loading = "lazy";
      image.addEventListener("error", () => image.remove(), { once: true });
      button.append(image);
    }
    const label = element("span", id);
    label.append(element("small", `${count} frames`));
    button.append(label);
    button.addEventListener("click", () => selectCharacter(id));
    ui.characters.append(button);
  }
}

function addField(parent, label, value) {
  if (value == null || value === "" || (Array.isArray(value) && !value.length)) return;
  const paragraph = element("p");
  paragraph.append(element("span", `${label}: `, "field-label"),
                   document.createTextNode(Array.isArray(value) ? value.join("; ") : String(value)));
  parent.append(paragraph);
}

function frameCard(frame) {
  const { record, characters, ids, dialogue, faces } = frame;
  const source = record.source;
  const card = element("article", "", "frame");
  const original = dataUrl(source.frame_path);
  const path = (ui.labeled.checked && dataUrl(record.image?.path)) || original;
  const image = element("img", "", "frame-image");
  image.alt = `${source.scene_id} at ${time(source.frame_timestamp)}`;
  image.loading = "lazy";
  let fallback = false;
  image.addEventListener("error", () => {
    if (!fallback && original && path !== original) {
      fallback = true;
      image.src = original;
    } else {
      image.replaceWith(element("p", "Frame image unavailable", "missing-image"));
    }
  });
  if (path) {
    image.src = path;
    card.append(frameMedia(image, source));
  } else card.append(frameMedia(element("p", "Frame path unavailable", "missing-image"), source));
  const content = element("div", "", "frame-content");
  const heading = element("div", "", "frame-heading");
  heading.append(element("h3", source.scene_id || "Unnamed scene"),
                 element("span", record.status || "unknown", `badge ${record.status || ""}`));
  content.append(heading, element("p",
    `Scene ${time(source.scene_start_time)}–${time(source.scene_end_time)} · Frame ${time(source.frame_timestamp)}`, "time"));
  if (ids.length) {
    const chips = element("div", "", "chips");
    for (const id of ids) {
      const button = element("button", id, "chip");
      button.type = "button";
      button.classList.toggle("active", ui.character.value === id);
      button.addEventListener("click", () => selectCharacter(id));
      chips.append(button);
    }
    content.append(chips);
  }
  if (record.error) content.append(element("p", record.error, "warning"));
  content.append(element("p", record.analysis?.visual_summary || "No completed visual analysis for this frame."));

  content.append(element("p", "Original transcript", "section-title"));
  if (dialogue.length) {
    for (const segment of dialogue) {
      const block = element("div", "", "transcript");
      block.append(element("p", `${time(segment.start_time)}–${time(segment.end_time)}`, "time"),
                   element("p", segment.text || ""));
      content.append(block);
    }
    content.append(element("p", "Dialogue may extend beyond this scene; the pictured person is not necessarily the speaker.", "muted"));
  } else content.append(element("p", "No transcript assigned to this scene.", "muted"));

  for (const character of characters) {
    const person = element("div", "", "person");
    person.append(element("strong", character.character_id || "Unidentified person"));
    if (character.face_id) person.append(element("span", ` · ${character.face_id}`, "muted"));
    addField(person, "Appearance", character.appearance);
    addField(person, "Expression", character.facial_expression);
    addField(person, "Apparent emotion (interpretation)", character.apparent_emotion);
    addField(person, "Actions", character.actions);
    content.append(person);
  }

  const details = element("details");
  details.append(element("summary", "Scene details and local face matches"));
  for (const [field, label] of Object.entries({ setting: "Setting", subjects: "Other subjects",
    objects: "Objects", visible_actions: "Other actions", visible_text: "Visible text",
    dialogue_summary: "Dialogue summary", limitations: "Limitations" })) {
    addField(details, label, record.analysis?.[field]);
  }
  if (faces.length) {
    const list = element("ul");
    for (const face of faces) {
      const score = typeof face.similarity === "number" ? ` · similarity ${face.similarity.toFixed(3)}` : "";
      list.append(element("li", `${face.face_id}: ${face.character_id || "unassigned"} · ${face.match_status || "unknown"}${score}${face.quality_reason ? ` · ${face.quality_reason}` : ""}`));
    }
    details.append(element("p", "Local face matches", "section-title"), list);
  } else details.append(element("p", "No local face detections saved.", "muted"));
  content.append(details);
  const raw = element("details");
  raw.append(element("summary", "Raw frame JSON"), element("pre", JSON.stringify(record, null, 2)));
  content.append(raw);
  card.append(content);
  return card;
}

function render() {
  stopPreview();
  const query = ui.search.value.trim().toLowerCase();
  const character = ui.character.value;
  const frames = state.frames.filter(frame =>
    (!query || frame.text.includes(query)) &&
    (!ui.status.value || frame.record.status === ui.status.value) &&
    (!character || (character === "unknown" ? frame.unknown : frame.ids.includes(character)))
  );
  const fragment = document.createDocumentFragment();
  for (const frame of frames) fragment.append(frameCard(frame));
  ui.frames.replaceChildren(fragment);
  ui.count.textContent = `(${frames.length} / ${state.frames.length})`;
  ui.empty.hidden = frames.length !== 0;
  renderReferences();
}

ui.video.addEventListener("change", () => {
  ui.search.value = "";
  ui.character.value = "";
  ui.status.value = "";
  loadVideo();
});
ui.reload.addEventListener("click", loadVideos);
ui.search.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(render, 150);
});
for (const control of [ui.character, ui.status, ui.labeled]) control.addEventListener("change", render);
ui.reset.addEventListener("click", () => {
  ui.search.value = "";
  ui.character.value = "";
  ui.status.value = "";
  render();
});
loadVideos();
window.addEventListener("pagehide", () => stopPreview(true));
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopPreview();
});
