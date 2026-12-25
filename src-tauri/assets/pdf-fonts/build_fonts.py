"""Build the static TTF fonts the Rust PDF report embeds.

The app ships variable woff2 fonts (src/assets/fonts). The PDF engine needs
static TTF files, so this makes one static instance per weight and writes it
next to this script. Run it again only if the source fonts change:

    python3 src-tauri/assets/pdf-fonts/build_fonts.py

Needs fontTools and brotli (pip install fonttools brotli).
"""

from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

TARGET = Path(__file__).resolve().parent
ROOT = TARGET.parents[2]
SOURCE = ROOT / "src" / "assets" / "fonts"

# Persian glyphs, then the Latin face used for Latin runs and digits.
FONTS = {
    "vazirmatn-arabic.woff2": ("Vazirmatn", "vazirmatn"),
    "plus-jakarta-sans-latin.woff2": ("Plus Jakarta Sans", "jakarta"),
}
WEIGHTS = {400: "Regular", 600: "SemiBold", 800: "ExtraBold"}


def build() -> None:
    for source, (family, stem) in FONTS.items():
        for weight, style in WEIGHTS.items():
            font = instantiateVariableFont(TTFont(SOURCE / source), {"wght": weight})
            font.flavor = None
            names = font["name"]
            for name_id in (16, 17, 21, 22, 25):
                names.removeNames(nameID=name_id)
            full = f"{family} {style}"
            names.setName(family, 1, 3, 1, 0x409)
            names.setName("Regular", 2, 3, 1, 0x409)
            names.setName(family, 16, 3, 1, 0x409)
            names.setName(style, 17, 3, 1, 0x409)
            names.setName(full, 4, 3, 1, 0x409)
            names.setName(full.replace(" ", "-"), 6, 3, 1, 0x409)
            font["OS/2"].usWeightClass = weight
            if "STAT" in font:
                del font["STAT"]
            out = TARGET / f"{stem}-{weight}.ttf"
            font.save(out)
            print(out.relative_to(ROOT), out.stat().st_size // 1024, "KB")


if __name__ == "__main__":
    build()
