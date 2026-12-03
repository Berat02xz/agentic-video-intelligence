# Evaluation utilities

## Face cluster labelling

Requires a completed face bank (`characters.json` with `status: completed`) under a processed video folder.

### Export sample crops and a CSV template

```bash
python -m eval.face_clusters_export /path/to/data/<video_id> \
  --output /path/to/data/<video_id>/eval/face_export \
  --samples 8
```

This writes:

- `face_clusters_labels.csv` with columns `cluster_id`, `n_faces`, `sample_paths`, `true_identity`, `notes`
- One `character_XXX_contact.png` contact sheet per cluster
- Optional per-face JPEG crops under `eval/face_crops/` (regenerated from saved frame JPEGs and bounding boxes when needed)

Fill `true_identity` in the CSV with ground-truth names. For finer purity, optionally supply a JSON map of `frame_path:face_id` → identity and pass it to the metrics script.

### Metrics

```bash
pip install matplotlib  # once, for the confusion-matrix PNG
python -m eval.face_clusters_metrics /path/to/data/<video_id> \
  /path/to/data/<video_id>/eval/face_export/face_clusters_labels.csv \
  --per-face-labels /path/to/per_face_labels.json
```

Outputs `face_cluster_metrics.json` (mean purity, identity split rate, cluster merge rate) and `cluster_confusion.png`.