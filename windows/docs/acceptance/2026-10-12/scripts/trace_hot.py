# Aggregate main-thread CPU samples in a Chrome trace by function (self and total time).
import collections
import gzip
import json
import sys

data = json.load(gzip.open(sys.argv[1], "rt", encoding="utf-8"))
events = data["traceEvents"] if isinstance(data, dict) else data

# Main renderer thread: the one with the most RunTask time.
threads = {(e["pid"], e["tid"]): e["args"]["name"] for e in events if e.get("name") == "thread_name"}
busy = collections.Counter()
for e in events:
    key = (e.get("pid"), e.get("tid"))
    if e.get("name") == "RunTask" and e.get("ph") == "X" and threads.get(key) == "CrRendererMain":
        busy[key] += e.get("dur", 0)
main = busy.most_common(1)[0][0]

long_tasks = sorted(
    (e["dur"] / 1000 for e in events
     if e.get("name") == "RunTask" and e.get("ph") == "X" and (e["pid"], e["tid"]) == main and e.get("dur", 0) > 50000),
    reverse=True)
print("main thread", main, "long tasks >50ms:", len(long_tasks), [round(x) for x in long_tasks[:12]])

# Top-level event categories on the main thread.
names = collections.Counter()
for e in events:
    if e.get("ph") == "X" and (e["pid"], e["tid"]) == main and e.get("name") in (
            "FunctionCall", "EvaluateScript", "Layout", "UpdateLayoutTree", "Paint", "PrePaint",
            "Layerize", "Commit", "MajorGC", "MinorGC", "V8.GC_SCAVENGER", "ParseHTML", "FireAnimationFrame",
            "TimerFire", "EventDispatch", "HitTest", "RunMicrotasks", "Decode Image", "ImageDecodeTask"):
        names[e["name"]] += e.get("dur", 0)
print("main-thread categories (ms):", {k: round(v / 1000) for k, v in names.most_common()})

# CPU profile samples.
nodes, samples, deltas = {}, [], []
for e in events:
    if e.get("name") in ("Profile", "ProfileChunk") and e.get("pid") == main[0]:
        c = e.get("args", {}).get("data", {}).get("cpuProfile", {})
        for n in c.get("nodes", []):
            nodes[n["id"]] = n
        samples += c.get("samples", [])
        deltas += e.get("args", {}).get("data", {}).get("timeDeltas", [])
parent = {}
for n in nodes.values():
    for ch in n.get("children", []):
        parent[ch] = n["id"]
for n in nodes.values():
    if "parent" in n:
        parent[n["id"]] = n["parent"]


def label(n):
    f = n["callFrame"]
    url = f.get("url", "").split("/")[-1].split("?")[0]
    return f"{f.get('functionName') or '(anon)'} {url}:{f.get('lineNumber', 0) + 1}"


self_t, total_t = collections.Counter(), collections.Counter()
for sid, dt in zip(samples, deltas[1:] + [0]):
    n = nodes.get(sid)
    if not n:
        continue
    name = label(n)
    self_t[name] += dt
    seen, cur = set(), sid
    while cur in nodes:
        lab = label(nodes[cur])
        if lab not in seen:
            total_t[lab] += dt
            seen.add(lab)
        cur = parent.get(cur)
skip = ("(idle)", "(program)", "(root)")
print("\nTOP SELF (ms)")
for k, v in self_t.most_common(25):
    print(round(v / 1000), k)
print("\nTOP TOTAL (ms)")
for k, v in total_t.most_common(45):
    if not k.startswith(skip):
        print(round(v / 1000), k)
