# Plan: draw map tiles on Google Colab

## Status (2026-12-16)
- **Slice 1 works.** Run on Colab from Morgan's Chrome on an L4 (22 GB; no A100 was free and Colab fell back
  silently). RESULT: 2048 px patch, 100 model calls in 373 s (3.7 s each), peak 9.2 GB on the GPU, 8 minutes
  end to end with the model already downloaded. A full 4096 px block would take about 21 minutes on an L4.
  The picture is clearly sharper than today's map at the same spot (windows, cars, crossings).
- The first run failed: with all three model parts loaded the card is full (20.8 GB) and the VAE ran out of
  memory. Fixed by using one part at a time below 48 GB (R9, `qwen.place`).
- **Next:** Morgan decides whether to do slice 2 (a real resumable run that writes to R2) and over what area.
- **Stubbed:** nothing is written to R2; no lake pinning; no pinning to finished neighbours; one patch only.
- **Not measured:** A100 speed and Colab units per hour (not available that day).

## Why
Drawing is the only step that needs a big GPU. It ran on rented Vast.ai machines, which Morgan's no-new-spend rule
(2026-11-12) ended. He already owns Colab compute units, so Colab can do the drawing at no new cost.

## Slice 1 (this one): a keyless test of one patch
Church Street, 2048 px at 11.5 cm/px (twice today's 23 cm/px), from the render the November high-res trial left in
R2 (`runs/hires-trial-1/renders/-3072_-1088.png`). It answers three questions for about an hour of A100 credits:
does our drawing stack run on Colab at all, how much GPU memory and time it takes, and whether the model (trained
at 23 cm/px) still draws well at twice the detail.

Everything it reads is public (R2 public bucket, Hugging Face), so Morgan pastes no keys. Results stay in the
notebook: a comparison picture (3D imagery, live map, new drawing, the OpenAI trial) and one `RESULT {...}` line.

Requirements, each with its test in `tests/test_colab_draw.py`:
- R1 The drawing covers exactly the render's pixels. `test_r1_*`
- R2 A GPU too small to decode the patch at once falls back to tiles and gives the same picture. `test_r2_*`
- R3 The live-map panel is cut from the live tiles under the patch. `test_r3_*`
- R4 One command leaves `drawn.png`, `compare.jpg`, `result.json` and prints one RESULT line. `test_r4_*`
- R5 A failure (for example a render with holes) is reported in result.json and the RESULT line. `test_r5_*`
- R6 The per-block time estimate uses the 340 model calls a real block takes. `test_r6_*`
- R9 On a small GPU the model parts swap after drawing and before decoding, and every window is known up
  front. `test_r9_*`
- R7 The notebook is valid, runs scripts that exist, and asks for no key. `test_r7_*`
- R8 Colab draws with the caption the model was trained with. `test_r8_*`

Files: `notebooks/colab_draw_test.ipynb` (thin: three cells), `pipeline/remote/colab_setup.sh` (environment),
`pipeline/remote/colab_draw.py` (the drawing), `pipeline/remote/qwen.py` (model code moved out of `draw.py`
unchanged; `draw.py` is since removed), `pipeline/caption.py` (the caption, moved out of `job.py`).

### Checked without a GPU
- `colab_draw.py --fake` end to end against the real public R2 files (render, live tiles, OpenAI trial picture).
- `colab_setup.sh` run for real on Linux, Python 3.12: torch 2.13.0+cu126 from the PyTorch index, ai-toolkit
  0.13.41 source, all its requirements; 7.4 GB, about 2 minutes. Also resolved against torch 2.12.1.
- In that environment, every import `qwen.py` makes from ai-toolkit succeeds and the model class constructs.

### Checked on the GPU run (Colab L4, torch 2.14.1+cu130)
- The int8 model loads and draws on Colab's torch build and driver; the pinned requirements install from GitHub.
- GPU memory: 20.8 GB with everything loaded (too much for 22 GB once work starts), 9.6 GB for text encoder plus
  VAE, 7.1 GB for the transformer, 9.2 GB peak while drawing.

## Slice 2 (only after a good test): a real run
A notebook that draws real map blocks, resumable (skip blocks whose latents are in R2), writing to R2 with two
keys in Colab Secrets. Needs 2x renders of the chosen area first (GitHub Actions, free), a decision on pinning 2x
blocks to each other and lake pinning at 2x (`water.py` assumes 23 cm/px), and a 2x tile level in the viewer.
