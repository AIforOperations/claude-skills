#!/usr/bin/env python3
"""visual-feedback CLI. Every command takes the page path; the store is <dir>/.review/<stem>.json.

  review.py serve <page|dir> [--port 8417]        serve the page's folder (foreground; run in background)
  review.py inject <page>                         add the pin layer before </body> (idempotent)
  review.py strip <page> [--out file]             drop layer, review notes and history; print or write
  review.py pins <page> [--all] [--json]          open pins as markdown, grouped by section (server must be up);
                                                  a pin's screenshots print as "image: <absolute path>", Read each one
  review.py reply <page> <n> <text>               add Claude's reply to pin number n
  review.py bake <page>                           write the user's text edits into the HTML, clear the baked ones
  review.py round <page> --label r1 --summary ".." [--archive done|all|3,7,9]
                                                  bake, archive pins, append a history entry
  review.py finalize <page> --label final --summary ".." [--out <stem>_final.html]
                                                  round (archive all) + clean final + working rebuilt from it
"""
import json, os, re, shutil, subprocess, sys, urllib.request
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
LAYER = os.path.join(HERE, "pin_layer.html")
PORT = int(os.environ.get("REVIEW_PORT", "8417"))  # pins, bake, round and finalize read the page from this port
L0, L1 = "<!-- visual_feedback:start -->", "<!-- visual_feedback:end -->"
N0, N1 = "<!-- review_notes:start -->", "<!-- review_notes:end -->"
H0, H1 = "<!-- review_history:start -->", "<!-- review_history:end -->"


def arg(flag, default=None):
    return sys.argv[sys.argv.index(flag) + 1] if flag in sys.argv else default


def now_local():
    n = datetime.now().astimezone()
    return f"{n.day} {n:%b %Y, %H:%M}"


def paths(page):
    page = os.path.abspath(page)
    d, f = os.path.split(page)
    stem = f.rsplit(".", 1)[0]
    return page, d, stem, os.path.join(d, ".review", stem + ".json")


def load_store(sp):
    if os.path.exists(sp):
        return json.load(open(sp, encoding="utf-8"))
    return {"pins": [], "edits": {}}


def save_store(sp, st):
    st["rev"] = st.get("rev", 0) + 1  # an open page that still has the old copy must merge before it saves
    os.makedirs(os.path.dirname(sp), exist_ok=True)
    with open(sp + ".tmp", "w", encoding="utf-8") as fh:
        json.dump(st, fh, indent=1, ensure_ascii=False)
    os.replace(sp + ".tmp", sp)


def read(p):
    return open(p, encoding="utf-8").read()


def write(p, s):
    open(p, "w", encoding="utf-8").write(s)


def cut(html, a, b):
    return re.sub(re.escape(a) + r".*?" + re.escape(b) + r"\n?", "", html, flags=re.S)


def server_up(port=PORT):
    try:
        urllib.request.urlopen(f"http://127.0.0.1:{port}/api/comments?page=_", timeout=1)
        return True
    except Exception:
        return False


def dom(page, mode, port=PORT):
    _, d, stem, _ = paths(page)
    if not server_up(port):
        sys.exit(f"review server is not up on {port}: start it with `review.py serve {d}` first")
    url = f"http://127.0.0.1:{port}/{os.path.basename(page)}"
    r = subprocess.run(["node", os.path.join(HERE, "dom.js"), url, mode], capture_output=True, text=True)
    if r.returncode:
        sys.exit("dom.js failed: " + r.stderr.strip())
    return json.loads(r.stdout)


# ---------- commands ----------
def cmd_serve():
    target = os.path.abspath(sys.argv[2])
    d = target if os.path.isdir(target) else os.path.dirname(target)
    port = arg("--port", str(PORT))
    os.execvp(sys.executable, [sys.executable, os.path.join(HERE, "review_server.py"), d, "--port", port])


def inject_html(html):
    html = cut(html, L0, L1)
    layer = read(LAYER)
    i = html.rfind("</body>")
    return (html[:i] + layer + html[i:]) if i >= 0 else html + layer


def cmd_inject():
    page = paths(sys.argv[2])[0]
    write(page, inject_html(read(page)))
    print(f"layer injected: {page}")


def strip_html(html):
    for a, b in ((L0, L1), (N0, N1), (H0, H1)):
        html = cut(html, a, b)
    return re.sub(r"\n{3,}", "\n\n", html)


def cmd_strip():
    page = paths(sys.argv[2])[0]
    out = arg("--out")
    s = strip_html(read(page))
    if out:
        write(out, s); print(f"written: {out}")
    else:
        sys.stdout.write(s)


def cmd_pins():
    page, d, stem, sp = paths(sys.argv[2])
    st = load_store(sp)
    pins = st.get("pins", [])
    if "--all" not in sys.argv:
        pins = [p for p in pins if not p.get("done")]
    if "--json" in sys.argv:
        print(json.dumps(pins, indent=1, ensure_ascii=False)); return
    anchors = {a["id"]: a for a in dom(page, "anchors")} if server_up() else {}
    groups = {}
    for p in sorted(pins, key=lambda p: p.get("n", 0)):
        a = anchors.get(p["id"], {})
        groups.setdefault(a.get("section") or "(page)", []).append((p, a))
    print(f"# {os.path.basename(page)} · {len(pins)} pins\n")
    for sec, items in groups.items():
        print(f"## {sec}")
        for p, a in items:
            print(f"- **Pin {p['n']}**{' (resolved)' if p.get('done') else ''} · {a.get('label', p.get('k'))}")
            if p.get("quote"):
                print(f"  - quote: \"{p['quote']}\"")
            print(f"  - note: {p.get('text', '')}")
            for name in p.get("shots", []):
                f = os.path.join(d, ".review", "shots", stem, os.path.basename(name))
                print(f"  - image: {f}" + ("" if os.path.exists(f) else "  (file missing)"))
            for r in p.get("replies", []):
                print(f"  - {r.get('by')}: {r.get('text')}")
        print()
    if st.get("edits"):
        print(f"## Text edits waiting to be baked: {len(st['edits'])}  (review.py bake)")


def cmd_reply():
    page, d, stem, sp = paths(sys.argv[2])
    n, text = int(sys.argv[3]), sys.argv[4]
    st = load_store(sp)
    for p in st["pins"]:
        if p.get("n") == n:
            p.setdefault("replies", []).append({"by": "Claude", "text": text, "at": datetime.now(timezone.utc).isoformat()})
            save_store(sp, st); print(f"reply added to pin {n}"); return
    sys.exit(f"no open pin {n}")


def bake(page, label=None):
    page, d, stem, sp = paths(page)
    st = load_store(sp)
    if not st.get("edits"):
        return 0, []
    html = read(page)
    done, missed = {}, []
    for e in dom(page, "edits"):
        pair = next(((o, n) for o, n in ((e.get("oldOuter"), e.get("newOuter")), (e.get("old"), e.get("new")))
                     if o and n is not None and html.count(o) == 1), None)
        if not pair:
            missed.append(e); continue
        html = html.replace(*pair)
        done[e["k"]] = e.get("new")
    write(page, html)
    key = f"edits_baked_{label or 'latest'}"
    st[key] = {**st.get(key, {}), **done}
    st["edits"] = {k: v for k, v in st["edits"].items() if k not in done}
    save_store(sp, st)
    return len(done), missed


def cmd_bake():
    n, missed = bake(sys.argv[2], arg("--label"))
    print(f"baked {n} edit(s)")
    report_missed(missed)


def report_missed(missed):
    for e in missed:
        print(f"NOT baked (place by hand, then delete from edits): k={e['k']}\n  old: {e.get('old')}\n  new: {e.get('new')}")


def history_entry(label, summary, counts):
    return (f'<div class="rv-row"><span class="rv-pn">{label}<small>{now_local()}</small></span><div>'
            f'<p class="rv-q">{counts}</p><p class="rv-a">{summary}</p></div></div>\n')


def add_history(html, entry):
    if H0 in html:
        i = html.index(H1)
        j = html.rfind("</div></section>", 0, i)
        return html[:j] + entry + html[j:]
    block = (f'{H0}\n<section class="rv-notes rv-history" id="review_history"><div>'
             f'<p class="rv-eyebrow">Review history · removed from the final page</p>'
             f'<h3>Rounds</h3>\n{entry}</div></section>\n{H1}\n')
    i = html.find(L0) if L0 in html else html.rfind("</body>")
    i = len(html) if i < 0 else i
    return html[:i] + block + html[i:]


def do_round(page, label, summary, archive):
    page, d, stem, sp = paths(page)
    st = load_store(sp)
    shutil.copy(sp, os.path.join(d, ".review", f"{stem}_{label}.json")) if os.path.exists(sp) else None
    n_baked, missed = bake(page, label)
    st = load_store(sp)
    pins = st.get("pins", [])
    if archive == "all":
        move = pins
    elif archive == "done":
        move = [p for p in pins if p.get("done")]
    else:
        ns = {int(x) for x in archive.split(",") if x.strip()}
        move = [p for p in pins if p.get("n") in ns]
    st[f"pins_{label}"] = st.get(f"pins_{label}", []) + move
    st["pins"] = [p for p in pins if p not in move]
    save_store(sp, st)
    counts = f"{len(move)} pin(s) closed, {n_baked} wording edit(s) baked, {len(st['pins'])} still open"
    write(page, add_history(read(page), history_entry(label, summary, counts)))
    print(f"round {label}: {counts}")
    report_missed(missed)
    return st


def cmd_round():
    label, summary = arg("--label"), arg("--summary")
    if not label or not summary:
        sys.exit("--label and --summary are required")
    do_round(sys.argv[2], label, summary, arg("--archive", "done"))


def cmd_finalize():
    page, d, stem, sp = paths(sys.argv[2])
    label, summary = arg("--label", "final"), arg("--summary")
    if not summary:
        sys.exit("--summary is required")
    st = load_store(sp)
    open_pins = [p for p in st.get("pins", []) if not p.get("done")]
    if open_pins and "--force" not in sys.argv:
        sys.exit(f"{len(open_pins)} pin(s) still open: " + ", ".join(str(p['n']) for p in open_pins) + ". Resolve them or pass --force")
    do_round(page, label, summary, "all")
    html = read(page)
    hist = re.search(re.escape(H0) + r".*?" + re.escape(H1) + r"\n?", html, re.S).group(0)
    final = strip_html(html)
    out = arg("--out", os.path.join(d, f"{stem}_final.html"))
    write(out, final)
    i = final.rfind("</body>")
    i = len(final) if i < 0 else i
    working = inject_html(final[:i] + hist + final[i:])
    write(page, working)
    print(f"final: {out}\nworking rebuilt from the final, history kept, layer on: {page}")


CMDS = {"serve": cmd_serve, "inject": cmd_inject, "strip": cmd_strip, "pins": cmd_pins, "reply": cmd_reply,
        "bake": cmd_bake, "round": cmd_round, "finalize": cmd_finalize}
if __name__ == "__main__":
    if len(sys.argv) < 3 or sys.argv[1] not in CMDS:
        sys.exit(__doc__)
    CMDS[sys.argv[1]]()
