"""R18: which drawn water is invented, given where the water map has water (scripts/mend_masks.py)."""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import mend_masks as M  # noqa: E402


def grids():
    return np.zeros((80, 80), bool), np.zeros((80, 80), bool)


def test_a_pond_the_map_does_not_know_is_listed_whole():
    blue, on_map = grids()
    blue[10:30, 10:40] = True
    assert (M.invented(blue, on_map) == blue).all()


def test_a_pond_on_the_map_is_left_alone():
    blue, on_map = grids()
    blue[10:30, 10:40] = True
    on_map[8:32, 8:42] = True
    assert not M.invented(blue, on_map).any()


def test_a_pond_that_only_touches_mapped_water_is_still_listed_whole():
    blue, on_map = grids()
    blue[10:30, 10:40] = True
    on_map[10:30, 10:14] = True                 # a small real pond under one end of a big invented one
    assert (M.invented(blue, on_map) == blue).all()


def test_real_water_keeps_its_bed_and_loses_an_invented_arm():
    blue, on_map = grids()
    blue[5:60, 5:40] = True                     # the lake
    on_map[5:60, 5:40] = True
    blue[20:35, 40:60] = True                   # a field beside it drawn as more lake
    got = M.invented(blue, on_map)
    assert got[20:35, 40:60].all() and not got[5:60, 5:40].any()


def test_a_stream_drawn_as_a_stream_is_left_alone():
    blue, on_map = grids()
    blue[40:42, 0:80] = True
    assert not M.invented(blue, on_map).any()


def test_a_stream_running_into_an_invented_pond_stays_and_the_pond_goes():
    blue, on_map = grids()
    blue[40:42, 0:80] = True
    blue[30:52, 30:55] = True
    got = M.invented(blue, on_map)
    assert got[30:52, 30:55].all() and not got[40:42, 0:20].any() and not got[40:42, 65:80].any()


def test_a_pool_is_too_small_to_matter():
    blue, on_map = grids()
    blue[10:12, 10:12] = True
    assert not M.invented(blue, on_map).any()


def test_teal_water_counts_as_drawn_water_and_meadow_and_roofs_do_not():
    t = np.zeros((512, 512, 3), np.uint8)
    t[...] = (112, 160, 52)                     # meadow
    t[0:64, 0:64] = (5, 74, 125)                # the style's water
    t[0:64, 100:164] = (40, 130, 135)           # teal: water fading into a field
    t[0:64, 200:264] = (150, 160, 170)          # a grey-blue roof
    w = M.drawn_water(Image.fromarray(t))
    assert w[4:28, 4:28].all() and w[4:28, 54:78].all() and not w[4:28, 104:128].any() and not w[100:, :].any()


def test_mapped_marsh_counts_as_wet_where_it_joins_mapped_water():
    blue, on_map = grids()
    marsh = np.zeros_like(blue)
    blue[5:60, 5:40] = True                     # the lake
    on_map[5:60, 5:40] = True
    blue[20:35, 40:60] = True                   # its marsh, drawn as open water
    blue[65:78, 50:70] = True                   # a reedy creek mouth: the creek is mapped, its reeds are marsh
    on_map[70:73, 50:70] = True
    blue[65:78, 5:30] = True                    # and a pond on a dry field
    marsh[15:80, 40:75] = True
    got = M.invented(blue, on_map, marsh)
    assert not got[:62].any() and not got[65:78, 50:70].any() and got[65:78, 5:30].all()


def test_a_pond_on_marsh_with_no_mapped_water_in_it_is_invented_whole():
    blue, on_map = grids()
    marsh = np.zeros_like(blue)
    marsh[10:70, 10:70] = True                  # a wet meadow, a wooded swamp
    blue[20:35, 20:45] = True                   # a pond the model drew on it
    blue[50:60, 20:45] = True                   # another, with a real pool in one corner: still no pond
    on_map[50:53, 20:26] = True
    got = M.invented(blue, on_map, marsh)
    assert got[20:35, 20:45].all() and got[50:60, 20:45].all()


def test_a_tenth_of_mapped_water_is_where_a_pond_on_marsh_becomes_real():
    for mapped, listed in ((2, True), (3, False)):          # 2 of 25 rows is 8%, 3 of 25 is 12%
        blue, on_map = grids()
        marsh = np.zeros_like(blue)
        marsh[5:75, 5:75] = True
        blue[20:45, 20:50] = True
        on_map[20:20 + mapped, 20:50] = True
        assert M.invented(blue, on_map, marsh).any() == listed


def test_on_dry_ground_the_marsh_rule_changes_nothing():
    blue, on_map = grids()
    blue[10:40, 10:40] = True                   # real water with a small invented arm, no marsh anywhere
    on_map[10:40, 10:40] = True
    blue[20:30, 40:55] = True
    got = M.invented(blue, on_map, np.zeros_like(blue))
    assert not got[10:40, 10:40].any() and got[20:30, 40:55].all()
