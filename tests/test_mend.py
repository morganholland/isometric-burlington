"""R18: ponds the drawing model invented on dry ground are painted over as meadow when tiles are cut."""
import io, json, sys, types
from pathlib import Path
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "pipeline"))
import mend  # noqa: E402

WATER, GRASS, ROOF = (20, 90, 140), (110, 170, 50), (200, 60, 50)


def drawing(n=64):
    """A 64-cell drawing: meadow, a pond (cells 10..30 square) with ripples and an island tree, and a second pond."""
    rng = np.random.default_rng(5)
    im = np.full((n * 16, n * 16, 3), GRASS, np.uint8)
    im[160:480, 160:480] = np.clip(np.array(WATER) + rng.normal(0, 6, (320, 320, 1)), 0, 255)
    im[300:330, 300:330] = (30, 110, 40)                      # a tree on an island
    im[700:900, 700:900] = WATER                              # another pond, a real one
    cells = np.zeros((n, n), bool); cells[10:30, 10:30] = True
    return im, cells


def test_r18_an_invented_pond_becomes_meadow_and_keeps_its_ripples_as_texture():
    im, cells = drawing()
    out = mend.ponds(im, cells)
    p = out[200:280, 200:280].reshape(-1, 3).astype(float)
    r, g, b = p.mean(axis=0)
    assert g > r + 25 and g > b + 60                           # green like the meadows around it
    assert 1.0 < p[:, 1].std() < 15                            # not a flat fill: the ripples are still there, as grass
    assert out.dtype == np.uint8 and out.shape == im.shape


def test_r18_nothing_else_changes_real_water_the_island_tree_and_the_meadow_stay():
    im, cells = drawing()
    out = mend.ponds(im, cells)
    assert (out[700:900, 700:900] == im[700:900, 700:900]).all()      # water outside the listed cells
    assert (out[305:325, 305:325] == im[305:325, 305:325]).all()      # what stands in the pond and is not water
    assert (out[:100] == im[:100]).all()
    im2 = im.copy(); im2[200:260, 200:260] = ROOF                       # a roof inside the listed cells
    assert (mend.ponds(im2, cells)[210:250, 210:250] == ROOF).all()


def test_r18_the_pond_s_blue_rim_goes_too_even_a_cell_past_the_listed_ones():
    im, cells = drawing()
    cells[10, :] = False; cells[:, 10] = False                 # the list stops a cell short of the drawn shore
    out = mend.ponds(im, cells).astype(int)
    blue = (out[..., 2] > out[..., 1] + 10) & (out[..., 2] > out[..., 0] + 40)
    assert not blue[150:490, 150:490].any()


def test_r18_no_listed_cells_returns_the_drawing_untouched():
    im, _ = drawing()
    assert mend.ponds(im, np.zeros((64, 64), bool)) is im


def test_r18_cutting_tiles_mends_the_listed_blocks_and_can_start_from_a_block_s_first_drawing(monkeypatch, tmp_path):
    from botocore.exceptions import ClientError
    import job, tiles, ext
    B = 4096
    store = {"manifest.json": json.dumps({"minZoom": -2, "maxZoom": 0, "angles": ["map-v1"] * 4}).encode()}

    def png(im):
        b = io.BytesIO(); im.save(b, "PNG"); return b.getvalue()
    pond = Image.new("RGB", (B, B), GRASS); pond.paste(WATER, (1600, 1600, 3200, 3200))
    for bx in (B, 2 * B, 3 * B):
        store[f"renders/a1/{bx}_0.png"] = png(Image.new("RGBA", (B, B), (10, 20, 30, 255)))
    store[f"drawn/map2/a1/{B}_0.png"] = png(pond)                                   # listed: mended
    store[f"drawn/map2/a1/{2 * B}_0.png"] = png(pond)                               # not listed: its pond is real
    store[f"drawn/map2/a1/{3 * B}_0.png"] = png(Image.new("RGB", (B, B), ROOF))    # a later redraw that went wrong
    store[f"redo-backup/map2/a1/{3 * B}_0.png"] = png(pond)                         # ... so its first drawing is used

    def get(k):
        if k not in store:
            raise ClientError({"Error": {"Code": "NoSuchKey", "Message": "The specified key does not exist."}}, "GetObject")
        return store[k]
    monkeypatch.setattr(job, "r2", types.SimpleNamespace(get_bytes=get, put_dir=lambda *a, **k: 0,
                                                       put_bytes=lambda k, d, ct=None, cache=None: store.__setitem__(k, d)))
    monkeypatch.setattr(ext, "blocks", lambda name, angle=0: [[B, 0], [2 * B, 0], [3 * B, 0]])
    masks = tmp_path / "masks" / "a1"; masks.mkdir(parents=True)
    m = np.zeros((256, 256), np.uint8); m[100:200, 100:200] = 255
    Image.fromarray(m).save(masks / f"{B}_0.png"); Image.fromarray(m).save(masks / f"{3 * B}_0.png")
    seen = {}

    def cut(im, bx, by, adir, q):
        Path(adir).mkdir(parents=True, exist_ok=True)
        seen[bx] = np.asarray(im.convert("RGB"))[2400, 2400].tolist()
        return set()
    monkeypatch.setattr(tiles, "cut_block", cut)
    monkeypatch.setattr(tiles, "pyramid", lambda *a, **k: None)
    r = job.run_tiles({"angle": 1, "kind": "ext-newtown-2", "ext": "newtown", "run": "map2", "min_zoom": -2,
                       "mend": str(tmp_path / "masks"), "from_backup": [f"{3 * B}_0"]}, tmp_path, open(tmp_path / "log", "w"))
    green = lambda p: p[1] > p[0] + 25 and p[1] > p[2] + 60
    assert green(seen[B]) and green(seen[3 * B])
    assert seen[2 * B] == list(WATER)
    assert r["mended"] == 2


def test_the_grass_is_uneven_and_runs_on_across_a_block_edge():
    import mend
    flat = np.zeros((512, 512, 3), np.uint8); flat[...] = (5, 74, 125)
    cells = np.ones((32, 32), bool)
    left = mend.ponds(flat, cells, (0, 0)).astype(int)
    right = mend.ponds(flat, cells, (512, 0)).astype(int)
    assert left[..., 1].std() > 1.5                                        # not one flat green
    assert abs(left[:, -1] - right[:, 0]).mean() < 3                      # no step where two blocks meet
    assert (left[..., 1] > left[..., 2] + 40).all()                       # and green everywhere


def test_a_slate_roof_and_real_water_two_cells_away_are_not_painted():
    import mend
    img = np.zeros((256, 256, 3), np.uint8); img[...] = (5, 74, 125)      # water everywhere
    img[40:56, 40:56] = (100, 120, 150)                                   # a slate roof standing in the listed pond
    cells = np.zeros((16, 16), bool); cells[0:6, 0:6] = True
    out = mend.ponds(img, cells, (-36864, 4096))
    assert (out[40:56, 40:56] == img[40:56, 40:56]).all()
    assert (out[:, 7 * 16:] == img[:, 7 * 16:]).all() and (out[7 * 16:] == img[7 * 16:]).all()
    assert (out[:80, :80, 1] > out[:80, :80, 2])[:36, :36].all()


def test_grey_lily_patches_inside_a_mended_pond_go_and_a_road_or_a_tree_through_it_stays():
    im, cells = drawing()
    PADS, ROAD = (95, 118, 86), (120, 120, 118)
    im[240:256, 240:272] = PADS                               # two cells of the model's lily pads, mid-pond
    im[400:416, 160:480] = ROAD                               # a road right across the pond
    out = mend.ponds(im, cells)
    r, g, b = out[240:256, 240:272].reshape(-1, 3).mean(axis=0)
    assert g > r + 25 and g > b + 60                          # the pads are meadow now
    assert (out[400:416, 200:440] == ROAD).all()              # the road is not
    assert (out[305:325, 305:325] == (30, 110, 40)).all()     # nor the island tree (its rim blends, as before)


def test_what_is_grey_inside_a_pond_but_no_lily_patch_stays():
    PADS = (95, 118, 86)
    for what, box, colour in (("a slate roof on the cell grid", (slice(240, 256), slice(240, 256)), (100, 120, 150)),
                              ("a plain grey roof on the grid", (slice(240, 256), slice(240, 256)), (120, 120, 118)),
                              ("a grey-green patch too big for pads", (slice(208, 272), slice(208, 272)), PADS),   # 16 cells
                              ("a grey-green bank running to the shore", (slice(240, 256), slice(160, 272)), PADS)):
        im, cells = drawing()
        im[box] = colour
        assert (mend.ponds(im, cells)[box] == colour).all(), what


def test_a_grey_green_cell_in_a_hole_the_list_leaves_out_stays():
    im, cells = drawing()
    cells[18:23, 18:23] = False                               # a 5 by 5 hole in the list: its middle is past the reach
    im[320:336, 320:336] = (95, 118, 86)
    assert (mend.ponds(im, cells)[320:336, 320:336] == (95, 118, 86)).all()
