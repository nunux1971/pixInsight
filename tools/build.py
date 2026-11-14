#!/usr/bin/env python3
"""Régénère le paquet AAAAMMJJ-CalquePixelMath.zip et updates.xri.

Usage (depuis la racine du dépôt) :  python3 tools/build.py
Ensuite : signer updates.xri dans PixInsight (Script > Development > CodeSign)
si tu utilises une signature, puis commit + push.
"""
import datetime
import hashlib
import pathlib
import re
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
NAME = "CalquePixelMath"
SCRIPT_DIR = ROOT / "src" / "scripts" / NAME
SCRIPT = SCRIPT_DIR / (NAME + ".js")
PI_VERSIONS = "1.9.4:1.9.99"

version = re.search(r'const VERSION = "([^"]+)"', SCRIPT.read_text(encoding="utf-8")).group(1)
date = datetime.date.today().strftime("%Y%m%d")
package = f"{date}-{NAME}.zip"

for old in ROOT.glob(f"*-{NAME}.zip"):
    old.unlink()

with zipfile.ZipFile(ROOT / package, "w", zipfile.ZIP_DEFLATED) as archive:
    for path in sorted(SCRIPT_DIR.rglob("*")):
        if path.is_file():
            info = zipfile.ZipInfo(path.relative_to(ROOT).as_posix(), (2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            archive.writestr(info, path.read_bytes())

sha1 = hashlib.sha1((ROOT / package).read_bytes()).hexdigest()

(ROOT / "updates.xri").write_text(f"""<?xml version="1.0" encoding="UTF-8"?>
<xri version="1.0">
   <description>
      <p>Dépôt de mises à jour du script Calque PixelMath.</p>
   </description>
   <platform os="all" arch="noarch" version="{PI_VERSIONS}">
      <package fileName="{package}" sha1="{sha1}" type="script" releaseDate="{date}">
         <title>Calque PixelMath {version}</title>
         <description>
            <p>Fusion de deux images alignées à travers un masque (bande progressive, uniforme ou image). Menu : Script &gt; Utilities &gt; Calque PixelMath.</p>
         </description>
      </package>
   </platform>
</xri>
""", encoding="utf-8")

print(f"{package}  sha1={sha1}  version={version}")
