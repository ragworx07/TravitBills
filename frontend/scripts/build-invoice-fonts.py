"""Rebuilds src/assets/fonts/invoice from the Google Fonts originals.

    pip install fonttools
    python build-invoice-fonts.py <folder with inter.ttf, mont.ttf and gelasio.ttf> <output folder>

The invoice draws the same files on screen, on paper and in the PDF. The PDF writer cannot use
variable fonts, so each weight is its own file.
"""

import sys
from pathlib import Path

from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

TEXT = [*range(0x20, 0x7F), *range(0xA0, 0x180), *map(ord, "–—‘’“”•…·₹×−")]
FONTS = [
    ("inter.ttf", {"opsz": 14, "wght": 400}, "Invoice Inter", "inter-400"),
    ("inter.ttf", {"opsz": 14, "wght": 600}, "Invoice Inter", "inter-600"),
    ("inter.ttf", {"opsz": 14, "wght": 700}, "Invoice Inter", "inter-700"),
    ("mont.ttf", {"wght": 700}, "Invoice Montserrat", "montserrat-700"),
    ("gelasio.ttf", {"wght": 700}, "Invoice Gelasio", "gelasio-700"),
]


def main(source: Path, target: Path) -> None:
    for file, axes, family, name in FONTS:
        font = instantiateVariableFont(TTFont(source / file), axes)
        options = Options()
        options.layout_features = ["kern"]
        options.hinting = False
        options.notdef_outline = True
        subsetter = Subsetter(options)
        subsetter.populate(unicodes=TEXT)
        subsetter.subset(font)
        for record in font["name"].names:
            if record.nameID in (1, 4, 16):
                record.string = f"{family} {axes['wght']}" if record.nameID != 16 else family
            elif record.nameID == 6:
                record.string = name
        font.save(target / f"{name}.ttf")


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
