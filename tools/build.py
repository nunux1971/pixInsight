#!/usr/bin/env python3
"""Régénère les paquets AAAAMMJJhhmm-<Script>.zip (heure UTC) et updates.xri.

Usage (depuis la racine du dépôt) :  python3 tools/build.py
Un paquet dont le contenu n'a pas changé est conservé tel quel : PixInsight ne
propose donc que les scripts réellement modifiés.
Ensuite : signer updates.xri dans PixInsight (Script > Development > CodeSign)
si tu utilises une signature, puis commit + push.
"""
import datetime
import hashlib
import pathlib
import re
import zipfile
from xml.sax.saxutils import escape

ROOT = pathlib.Path(__file__).resolve().parent.parent
PI_VERSIONS = "1.9.4:1.9.99"

# Pour ajouter un script : src/scripts/<nom>/<nom>.js + une entrée ici.
SCRIPTS = [
    {
        "name": "CalquePixelMath",
        "title": "Calque PixelMath",
        "description": "Fusion de deux images alignées à travers un masque (bande progressive, "
                       "uniforme ou image). Menu : Script > Utilities > Calque PixelMath.",
    },
    {
        "name": "HarmoniserFondCiel",
        "title": "Harmoniser le fond de ciel",
        "description": "Corrige les bandes, taches colorées et gradients du fond de ciel des images "
                       "starless. Menu : Script > Utilities > Harmoniser le fond de ciel.",
    },
]


def script_files(name):
    folder = ROOT / "src" / "scripts" / name
    return {p.relative_to(ROOT).as_posix(): p.read_bytes()
            for p in sorted(folder.rglob("*")) if p.is_file()}


def build_package(name):
    """Renvoie le chemin du zip, recréé seulement si son contenu a changé."""
    files = script_files(name)
    existing = sorted(p for p in ROOT.glob("*.zip") if re.fullmatch(rf"\d+-{name}\.zip", p.name))
    if len(existing) == 1:
        with zipfile.ZipFile(existing[0]) as archive:
            if {n: archive.read(n) for n in archive.namelist()} == files:
                return existing[0]
    for old in existing:
        old.unlink()
    package = ROOT / f"{datetime.datetime.now(datetime.timezone.utc):%Y%m%d%H%M}-{name}.zip"
    with zipfile.ZipFile(package, "w", zipfile.ZIP_DEFLATED) as archive:
        for path, data in files.items():
            info = zipfile.ZipInfo(path, (2026, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            archive.writestr(info, data)
    return package


entries = []
for script in SCRIPTS:
    name = script["name"]
    source = (ROOT / "src" / "scripts" / name / f"{name}.js").read_text(encoding="utf-8")
    version = re.search(r'^(?:const|var) \w*VERSION\s*=\s*"([^"]+)"', source, re.M).group(1)
    package = build_package(name)
    sha1 = hashlib.sha1(package.read_bytes()).hexdigest()
    entries.append(f"""      <package fileName="{package.name}" sha1="{sha1}" type="script" releaseDate="{package.name.split('-')[0]}">
         <title>{escape(script["title"])} {version}</title>
         <description>
            <p>{escape(script["description"])}</p>
         </description>
      </package>
""")
    print(f"{package.name}  sha1={sha1}  version={version}")

(ROOT / "updates.xri").write_text(f"""<?xml version="1.0" encoding="UTF-8"?>
<xri version="1.0">
   <description>
      <p>Dépôt de mises à jour des scripts PixInsight de nunux1971.</p>
   </description>
   <platform os="all" arch="noarch" version="{PI_VERSIONS}">
{"".join(entries)}   </platform>
</xri>
""", encoding="utf-8")
