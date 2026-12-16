# Tile drawing (the GPU step) and running it outside Vast.ai

- The whole R2 bucket is publicly readable at the r2.dev address (renders, LoRA, run logs, live tiles). Anything
  that only reads needs no keys. Only writes need the R2 keys.
- Past run logs in R2 answer most "how long / how much" questions: `runs/<job>/draw-a<angle>.json` has seconds and
  model calls per block (340 calls, about 290 s on an RTX PRO 6000), `runs/train-*/run.log` has the ai-toolkit commit.
- ai-toolkit is not on PyPI and its GitHub repo is outside this project's GitHub scope, so the build container
  cannot clone it. Its exact source and package versions can be read from the public Docker image
  (`ostris/aitoolkit:<tag>`) through the registry API: the layer after `COPY requirements*.txt` holds the
  requirements, the `git clone` layer holds the source, the `pip install` layer's `*.dist-info` names are the freeze.
- ai-toolkit imports `torchaudio` at import time (`toolkit/config_modules.py`) though its requirements do not list
  it: install torch, torchvision and torchaudio together.
- Its requirements pin `scipy==1.12.0`, which drags numpy back to 1.26. Never install them into an environment
  you share (Colab's own): build a separate one with `uv venv`, and pass the torch versions as a constraints file
  so the resolver keeps the torch you chose.
- On someone else's GPU runtime, install the same torch version and CUDA build the runtime already ships: that is
  the one build known to match its driver. PyPI's default torch wheel is CUDA 13 and needs a recent driver.
- `draw.py` cannot be imported off a Vast machine (it opens an R2 client and reads /root files at import). Code
  two runners share belongs in a module with no import-time side effects (`pipeline/remote/qwen.py`).
- A function default like `def f(get=fetch)` captures the function at definition time, so a test that patches
  `fetch` silently hits the real network. Default to `None` and look the helper up inside.
- The November OpenAI high-res trial drew 12 pictures and only 1 passed the automatic "nothing moved" check.
