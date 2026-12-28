#!/usr/bin/env python3
"""Subset Material Symbols to the ligature icons the mobile UI actually uses.

Usage: python3 scripts/subset-icon-font.py [source.woff2] [output.woff2]

Requires fontTools (`pip install fonttools brotli`). Update ICONS whenever a
new `SymbolIcon`/`MobileEmpty`/`SettingsTile` icon name is added.
"""

from pathlib import Path
import sys

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "src/assets/fonts/material-symbols-outlined.woff2"
OUTPUT = Path(sys.argv[2]) if len(sys.argv) > 2 else SOURCE

ICONS = """
add album arrow_back auto_awesome bar_chart chevron_right close cloud_off
contrast dark_mode database delete_sweep equalizer error_outline expand_less
expand_more favorite file_download folder folder_open history home hourglass
hub info keyboard_arrow_down library_music light light_mode lyrics more_horiz
more_vert music_note north_west open_in_new palette pause person play_arrow
playlist_add podcasts privacy queue queue_music radio recommend remove repeat
repeat_one replay save search search_off settings shelves shield_lock shuffle
skip_next skip_previous speaker storage switch sync tab title trending_up tune
""".split()


def main() -> None:
    font = TTFont(SOURCE)
    cmap = font.getBestCmap()
    glyphs = {cmap[ord(char)] for char in "abcdefghijklmnopqrstuvwxyz_"}

    targets: dict[str, str] = {}
    for lookup in font["GSUB"].table.LookupList.Lookup:
        for subtable in lookup.SubTable:
            real = subtable.ExtSubTable if hasattr(subtable, "ExtSubTable") else subtable
            if hasattr(real, "ligatures"):
                for first, ligatures in real.ligatures.items():
                    for ligature in ligatures:
                        sequence = [first, *ligature.Component]
                        name = "".join("_" if glyph == "underscore" else glyph for glyph in sequence)
                        targets[name] = ligature.LigGlyph

    missing = [icon for icon in ICONS if icon not in targets]
    if missing:
        raise SystemExit(f"Unknown icon names: {', '.join(missing)}")
    glyphs.update(targets[icon] for icon in ICONS)

    font.close()
    options = subset.Options()
    options.layout_features = ["rclt", "rlig"]
    options.layout_closure = False
    options.flavor = "woff2"
    subsetter = subset.Subsetter(options=options)
    subsetter.populate(glyphs=glyphs)
    font = TTFont(SOURCE)
    subsetter.subset(font)
    font.flavor = "woff2"
    font.save(OUTPUT)


if __name__ == "__main__":
    main()
