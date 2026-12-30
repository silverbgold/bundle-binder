#!/usr/bin/env python3
"""Copies sale photos from Supabase to web/photos/ as smaller files, so buyers download them from brickroomhq.com.
web/photos/<id>.webp is the photo, web/photos/s/<id>.webp a small one for board previews, and list.js says which are there.
Usage: python3 tools/mirror_photos.py --new               photos of published sales not here yet (.github/workflows/photos.yml runs this)
       python3 tools/mirror_photos.py cards/<id>.jpg ...  just these
Originals are never touched, and copies are never removed."""
import io, json, pathlib, re, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageOps

ROOT = pathlib.Path(__file__).resolve().parent.parent / "web"
OUT = ROOT / "photos"
CFG = (ROOT / "config.js").read_text()
API, KEY = (re.search(k + r':\s*"([^"]+)"', CFG).group(1) for k in ("supabaseUrl", "supabaseAnonKey"))   # both are public
BASE = API + "/storage/v1/object/public/card-photos/"
MAX_BYTES = 850_000_000       # GitHub Pages allows a site of about 1 GB
ID = re.compile(r"cards/([0-9a-f-]{36})\.jpg")

def one(i):
    big, small = OUT / f"{i}.webp", OUT / "s" / f"{i}.webp"
    if big.exists() and small.exists(): return 0, 0
    raw = urllib.request.urlopen(BASE + f"cards/{i}.jpg", timeout=60).read()
    im = ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert("RGB")
    for path, size, q in ((big, 2200, 74), (small, 1000, 68)):   # small last: both there means finished
        c = im.copy(); c.thumbnail((size, size), Image.LANCZOS); c.save(path, "WEBP", quality=q, method=4)
    return len(raw), big.stat().st_size

def wanted():   # photos in published sales that haven't closed (supabase/round5.sql)
    rq = urllib.request.Request(API + "/rest/v1/rpc/photos_to_copy", b"{}", {"apikey": KEY, "Authorization": "Bearer " + KEY, "Content-Type": "application/json"})
    return json.load(urllib.request.urlopen(rq, timeout=60))

def safe(i):   # one bad photo shouldn't hold up the rest: it keeps loading from Supabase
    try: return one(i)
    except Exception as e: print(f"::warning::{i} not copied: {e}"); return 0, 0

if __name__ == "__main__":
    ids = sorted(set(ID.findall(" ".join(wanted() if sys.argv[1:] == ["--new"] else sys.argv[1:]))))
    (OUT / "s").mkdir(parents=True, exist_ok=True)
    todo = [i for i in ids if not (OUT / "s" / f"{i}.webp").exists()]
    if todo and sum(f.stat().st_size for f in ROOT.rglob("*") if f.is_file()) + len(todo) * 700_000 > MAX_BYTES:
        sys.exit("::error::The site is nearly at GitHub's 1 GB limit, so new sale photos aren't being copied. Remove photos of old sales from web/photos.")
    with ThreadPoolExecutor(4) as ex: r = list(ex.map(safe, ids))
    have = sorted(p.stem for p in OUT.glob("*.webp") if (OUT / "s" / p.name).exists())
    (OUT / "list.js").write_text("// written by tools/mirror_photos.py: photos served from this site instead of Supabase\nwindow.BBPhotos = \"" + " ".join(have) + "\";\n")
    print(f"{len(ids)} asked, {sum(1 for a in r if a[0])} copied, {sum(a[0] for a in r)/1e6:.0f} MB -> {sum(a[1] for a in r)/1e6:.0f} MB; {len(have)} on the site")
