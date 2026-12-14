# Store, markers, server

## Files
| What | Where |
|---|---|
| Working page | `<dir>/<stem>.html`, with the pin layer, notes and history inside |
| Final page | `<dir>/<stem>_final.html`, or `--out` |
| Pins and edits | `<dir>/.review/<stem>.json` |
| Backup of each round | `<dir>/.review/<stem>_<label>.json` |
| Screenshots on pins | `<dir>/.review/shots/<stem>/` |

## Store JSON
```json
{"pins": [{"id": "mw7uw4sx", "n": 1, "k": "8vp0q0", "rx": 0.04, "ry": 0.14, "quote": "", "text": "Make this shorter",
           "done": false, "created": "2026-01-08T13:16:35Z",
           "replies": [{"by": "Claude", "text": "...", "at": "..."}], "shots": ["mw7uw4sx_19a2b3c4d5e.png"]}],
 "edits": {"yk3i0c": "New wording"},
 "rev": 12, "pins_r1": [], "edits_baked_r1": {}}
```
- `k` is a hash of the block's text (first 160 characters), with `-2`, `-3` for repeats. `"page"` is a pin on no block.
- `rx`, `ry` are fractions of the block's box, so a pin stays in place when the layout moves. When the block's text
  changes, the pin loses its block and gets an amber ring.
- `rev` goes up with every save. The page must send the `rev` it started from. If `review.py` saved in between, the server
  answers 409 with the current store, and the page merges and saves again. If you edit the store by hand, add 1 to `rev`.
- `edits[k]` is the new inner HTML of block `k`. Bake edits before you change that text, or the edit loses its block.
- `replies[].by` is `You` for the user and `Claude` for `review.py reply`.
- Screenshots are never deleted. Removing one from a pin only drops its name.

## Markers in the working page
| Block | Markers | Written by |
|---|---|---|
| Pin layer | `<!-- visual_feedback:start -->` to `<!-- visual_feedback:end -->` | `review.py inject` |
| Review notes | `<!-- review_notes:start -->` to `<!-- review_notes:end -->` | you, by hand |
| History | `<!-- review_history:start -->` to `<!-- review_history:end -->` | `review.py round` |

`finalize` and `strip` remove all three.

Review notes, as the last child of the section they answer:
```html
<!-- review_notes:start -->
<div class="rv-notes"><p class="rv-eyebrow">Review notes, round 2</p>
  <h3>Pricing table</h3>
  <div class="rv-row"><span class="rv-pn">4, 7</span><div>
    <p class="rv-q">The user's point, in one line.</p>
    <p class="rv-a">The answer, and what changed.</p></div></div>
</div>
<!-- review_notes:end -->
```

## Server
`review_server.py <dir> [--port 8417]` listens on 127.0.0.1 only. It refuses requests from any other website or host name.
- `GET` and `POST /api/comments?page=<file>`: the whole store. A POST replaces it, except the archives.
- Files whose name starts with a dot, such as `.env`, are not served.
- `POST /api/shot?page=<file>&pin=<id>`: one PNG, JPEG, WebP or GIF, 15 MB at most.

With the server off, the page shows a warning and keeps pins in the browser only. `review.py` cannot read those.
