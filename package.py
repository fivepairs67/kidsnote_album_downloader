"""Build a standalone extension from a fixed list of files. Python 3.9+."""
import argparse
import json
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

root = Path(__file__).resolve().parent
parser = argparse.ArgumentParser()
parser.add_argument("--qr", type=Path, help="Optional private PNG outside the source tree")
args = parser.parse_args()
manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
names = {"manifest.json", "LICENSE", "README.md", "PRIVACY.md", "popup.html", "popup.css",
         "popup.js", "sw.js", "period.js", "diagnostics.js", "ledger.js", "review.js"}
names.update(manifest["icons"].values())
for script in manifest["content_scripts"]:
    names.update(script["js"])
files = {}
for name in names:
    src = (root / name).resolve()
    if not src.is_relative_to(root) or name != src.relative_to(root).as_posix():
        raise ValueError(name)
    files[name] = src.read_bytes()

if args.qr:
    if args.qr.resolve().is_relative_to(root):
        parser.error("Keep the private QR outside this repository.")
    qr = args.qr.read_bytes()
    if not qr.startswith(bytes.fromhex("89504e470d0a1a0a")):
        parser.error("A PNG image is required.")
    marker = b'<img width="216" height="216"'
    if files["popup.html"].count(marker) != 1:
        raise ValueError("Missing QR slot")
    files["popup.html"] = files["popup.html"].replace(marker, b'<img src="kakaopay-qr.png" width="216" height="216"')
    files["kakaopay-qr.png"] = qr

buf = BytesIO()
with ZipFile(buf, "w") as archive:
    for name in sorted(files):
        archive.writestr(ZipInfo(name), files[name], compress_type=ZIP_DEFLATED)
with ZipFile(buf) as archive:
    assert archive.testzip() is None
    assert all(archive.read(name) == data for name, data in files.items())
kind = "store" if args.qr else "public"
target = root / f"kidsnote_album_downloader-{manifest['version']}-{kind}.zip"
target.write_bytes(buf.getvalue())
print(target.name, len(files), "files")
