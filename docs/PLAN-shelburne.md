# Plan: add Shelburne village, Shelburne Farms and the Museum

## Status (2026-12-18)
- **Chosen by Morgan 2026-12-18** ("Shelburne village and Farms first"). Estimate: about 97 new normal-detail
  blocks over four views, about 38 hours on a Colab L4, about 70 Colab units. Ask Morgan before the run starts
  (it passes his 10 hour mark).
- **In progress:** free coverage test, job `render-test-shelburne`: 2 by 2 frames at the village green, the
  Museum, the Inn at Shelburne Farms, the Farm Barn and open farmland between. Results in the public bucket under
  `runs/render-test-shelburne/`. It answers whether Google's 3D model is good enough here.
- **Not started:** everything below.
- **Stubbed:** nothing.

## What it is
The map's region grows south along the lake to take in Shelburne village, Shelburne Farms and Shelburne Museum,
at today's normal detail (23 cm per pixel), in all four views. The rest of Shelburne is a later piece.

## Known gaps to close (requirements get numbered once the test is back)
- `pipeline/geo.py` builds the region from whole towns; it needs a way to add a named part of a town without
  moving the origin, so existing blocks keep their coordinates.
- `pipeline/remote/colab_run.py` draws only double-detail areas (`data/grid_x2.json`); it needs normal blocks.
- Renders of the new blocks (GitHub Actions, free), lake pinning along the new shore, tiles, manifest.
- `pipeline/labels.py`, `pipeline/streetlife.py`, `pipeline/buildings.py` rerun for the bigger area.
- New hand-picked places, site wording, bus and train overlays checked at the new edge.
- Check the tile bucket stays inside Cloudflare's free storage.

## Shared files this will touch
`pipeline/geo.py`, `data/grid.json`, `pipeline/job.py`, `pipeline/remote/colab_run.py`, `notebooks/colab_run.ipynb`,
`data/places.json`, `viewer/labels.json`, `viewer/streets.json`, `viewer/lights.json`, `README.md`.
