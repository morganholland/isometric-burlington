#!/usr/bin/env bash
# Runs ON a Google Colab GPU runtime, once per session: builds the environment colab_draw.py needs.
# Its own Python environment (so nothing fights Colab's preinstalled packages), with the same torch
# build Colab ships (so it matches Colab's GPU driver), and ai-toolkit at the commit the map was drawn with.
set -euo pipefail
ROOT=${ISO_ROOT:-/content}
VENV=$ROOT/isovenv
AITK=$ROOT/ai-toolkit
AITK_COMMIT=883d676          # ai-toolkit 0.13.41, the code inside the ostris/aitoolkit image draw.sh uses
if [ -f "$VENV/.ready" ]; then
  # an environment built by an older notebook in this session may lack the storage client
  "$VENV/bin/python" -c "import boto3" 2>/dev/null || uv pip install -q -p "$VENV/bin/python" boto3 -c "$ROOT/torch-pins.txt"
  echo "environment already built"; exit 0
fi
echo "1/4 tools"
python3 -m pip install -q uv
read -r TV CU <<<"$(python3 -c "import torch; print(torch.__version__.split('+')[0], (torch.version.cuda or '12.6').replace('.', ''))" 2>/dev/null || echo "2.13.0 126")"
IDX="https://download.pytorch.org/whl/cu$CU"
echo "2/4 torch $TV for CUDA $CU"
rm -rf "$VENV"                 # a half-built one from a failed earlier try
uv venv -q --python 3.12 "$VENV"
PY="$VENV/bin/python"
uv pip install -q -p "$PY" "torch==$TV" torchvision torchaudio --index-url "$IDX" \
  || uv pip install -q -p "$PY" torch torchvision torchaudio --index-url "$IDX"     # newest this CUDA index has
"$PY" -c "import torch, torchvision, torchaudio as a; print(f'torch=={torch.__version__}\ntorchvision=={torchvision.__version__}\ntorchaudio=={a.__version__}')" > "$ROOT/torch-pins.txt"
echo "3/4 ai-toolkit $AITK_COMMIT"
if [ ! -d "$AITK/.git" ]; then git clone -q https://github.com/ostris/ai-toolkit "$AITK"; fi
git -C "$AITK" checkout -q "$AITK_COMMIT"
echo "4/4 its requirements (a few minutes)"
uv pip install -q -p "$PY" -r "$AITK/requirements.txt" -c "$ROOT/torch-pins.txt"
"$PY" -c "import torch; print('torch', torch.__version__, 'GPU:', torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'NONE')"
uv pip install -q --python "$VENV/bin/python" boto3 -c "$ROOT/torch-pins.txt"
touch "$VENV/.ready"
echo "environment built"
