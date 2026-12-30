#!/usr/bin/env python3
"""Copies sale photos from Supabase to web/photos/ as smaller files, so buyers download them from brickroomhq.com.
web/photos/<id>.webp is the photo, web/photos/s/<id>.webp a small one for board previews, and list.js says which are there.
Usage: python3 tools/mirror_photos.py cards/<id>.jpg ...   (or the same list on stdin). Originals are never touched."""
import io, pathlib, re, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageOps

ROOT = pathlib.Path(__file__).resolve().parent.parent / "web"
OUT = ROOT / "photos"
BASE = re.search(r'supabaseUrl:\s*"([^"]+)"', (ROOT / "config.js").read_text()).group(1) + "/storage/v1/object/public/card-photos/"
ID = re.compile(r"cards/([0-9a-f-]{36})\.jpg")

def one(i):
    big, small = OUT / f"{i}.webp", OUT / "s" / f"{i}.webp"
    if big.exists() and small.exists(): return 0, 0
    raw = urllib.request.urlopen(BASE + f"cards/{i}.jpg", timeout=60).read()
    im = ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert("RGB")
    for path, size, q in ((big, 2200, 74), (small, 1000, 68)):   # small last: both there means finished
        c = im.copy(); c.thumbnail((size, size), Image.LANCZOS); c.save(path, "WEBP", quality=q, method=4)
    return len(raw), big.stat().st_size

if __name__ == "__main__":
    ids = sorted(set(ID.findall(" ".join(sys.argv[1:]) or sys.stdin.read())))
    (OUT / "s").mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(4) as ex: r = list(ex.map(one, ids))
    have = sorted(p.stem for p in OUT.glob("*.webp") if (OUT / "s" / p.name).exists())
    (OUT / "list.js").write_text("// written by tools/mirror_photos.py: photos served from this site instead of Supabase\nwindow.BBPhotos = \"" + " ".join(have) + "\";\n")
    print(f"{len(ids)} asked, {sum(1 for a in r if a[0])} copied, {sum(a[0] for a in r)/1e6:.0f} MB -> {sum(a[1] for a in r)/1e6:.0f} MB; {len(have)} on the site")
