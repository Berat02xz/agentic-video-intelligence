import json
import sys
import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import eval.run_matrix_eval as R

ids = set(open(sys.argv[1]).read().split())
out = ROOT / "eval" / sys.argv[2]
QS = list(R.QUESTIONS)
for r in csv.DictReader(open(ROOT / "eval" / "matrix_questions_new_preregistered.csv", encoding="utf-8")):
    QS.append((r["id"], r["category"], r["question"]))
d = R.folder()
ev = R.VideoEvidence(d)
rows = json.loads(out.read_text()) if out.exists() else []
done = {r["id"] for r in rows}
spent = sum(r["cost_usd"] for r in rows)
for qid, g, q in QS:
    if qid not in ids or qid in done:
        continue
    if spent > 1.2:
        print("BUDGET")
        break
    r = R.run_one(d, ev, qid, g, q)
    spent += r["cost_usd"]
    rows.append(r)
    out.write_text(json.dumps(rows, indent=1, ensure_ascii=False))
    print(qid, r["latency_s"], r["error"], round(spent, 4), flush=True)