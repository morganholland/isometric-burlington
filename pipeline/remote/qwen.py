"""The drawing model itself: Qwen-Image-2.1-Turbo plus our trained LoRA, and the per-window call the
joint sampler makes. Shared by draw.py (rented GPUs) and colab_draw.py (Google Colab). Needs a GPU and
ai-toolkit on sys.path (AITK), so nothing here is imported by the CPU tests."""
import numpy as np
import torch

import sampler as S

LAT = 16


def load_model(lora_path):
    from toolkit.config_modules import ModelConfig, NetworkConfig
    from toolkit.lora_special import LoRASpecialNetwork
    from safetensors.torch import load_file
    from extensions_built_in.diffusion_models.qwen_image_2 import QwenImage2Model
    # ModelConfig's dtype defaults to float16, which would leave the VAE in fp16 while reference images are
    # encoded in bf16 (encode_condition_images uses the model dtype). Training ran everything in bf16.
    cfg = ModelConfig(arch="qwen_image_2", quantize=True, qtype="convrot8", quantize_te=True, qtype_te="convrot8", model_kwargs={"turbo": True},
                      dtype="bf16", vae_dtype="bf16", te_dtype="bf16",
                      name_or_path="Comfy-Org/Qwen-Image-2.1/diffusion_models/qwen_image_2.1_turbo_int8_convrot.safetensors")
    model = QwenImage2Model(device="cuda:0", model_config=cfg, dtype="bf16")
    model.load_model()
    model.vae.to(model.device_torch, dtype=model.torch_dtype)
    model.vae_torch_dtype = model.torch_dtype
    vd = next(model.vae.parameters()).dtype
    assert vd == model.torch_dtype, f"VAE is {vd}, model is {model.torch_dtype}"
    sd = load_file(lora_path)
    dim = int(sd[next(k for k in sd if k.endswith("lora_A.weight") or k.endswith("lora_down.weight"))].shape[0])
    sd = {k.replace("diffusion_model.", "transformer."): v for k, v in sd.items()}
    nc = NetworkConfig(type="lora", linear=dim, linear_alpha=dim, transformer_only=True)
    LoRASpecialNetwork.LORA_PREFIX_UNET = "lora_transformer"
    net = LoRASpecialNetwork(text_encoder=None, unet=model.model, lora_dim=dim, multiplier=1.0, alpha=dim,
                             train_unet=True, train_text_encoder=False, network_config=nc, network_type="lora",
                             transformer_only=True, is_transformer=True, target_lin_modules=model.target_lora_modules,
                             base_model=model)
    net.apply_to(None, model.model, apply_text_encoder=False, apply_unet=True)
    net.force_to(model.device_torch, dtype=model.torch_dtype)
    net.eval(); net.requires_grad_(False)
    net._update_torch_multiplier()
    missing = net.load_weights(sd)
    if missing:   # keys that matched nothing: we would be drawing with the plain model
        raise RuntimeError(f"LoRA did not load cleanly: {str(missing)[:500]}")
    net.multiplier = 1.0; net.is_active = True
    # LoRA modules hold only a weakref to their network: keep it alive for as long as the model is
    model.network = net
    print("LoRA loaded, rank", dim)
    return model


def place(model, on_gpu):
    """For GPUs too small to hold everything at once (the model's three parts fill about 21 GB before any
    work): keep only the named parts, of 'transformer', 'text' and 'vae', on the GPU and park the rest in
    ordinary memory. The LoRA stays on the GPU throughout."""
    import gc
    parts = {"transformer": model.model, "text": model.text_encoder[0], "vae": model.vae}
    for name, mod in parts.items():
        if name not in on_gpu:
            mod.to("cpu")
    gc.collect(); torch.cuda.empty_cache()
    for name in on_gpu:
        parts[name].to(model.device_torch)
    print(f"on the GPU now: {', '.join(on_gpu)} ({torch.cuda.memory_allocated() / 2**30:.1f} GB held)", flush=True)


def to_tensor(img):
    a = torch.from_numpy(np.asarray(img.convert("RGB"), dtype=np.float32) / 255.0).permute(2, 0, 1)[None]
    return a


class WindowModel:
    """Per-window conditioning is cached for the whole block (8 steps reuse it)."""

    def __init__(self, model, render_canvas, caption):
        self.m = model
        self.caption = caption
        self.render = render_canvas          # PIL RGB, canvas size in pixels
        self.cache = {}
        self.dev = model.device_torch
        self.dtype = model.torch_dtype

    def cond(self, pos):
        if pos not in self.cache:
            y, x = pos
            crop = self.render.crop((x * LAT, y * LAT, (x + S.WIN) * LAT, (y + S.WIN) * LAT))
            t = to_tensor(crop).to(self.dev)
            size = (S.WIN * LAT, S.WIN * LAT)
            with torch.no_grad():
                pe = self.m.get_prompt_embeds(self.caption, control_images=[[t]], target_size=size)
                cond = self.m.pad_prompt_embeds(pe)
                # the same resize the prompt encoder applied, so slot and token counts agree
                prepared = self.m._prepare_control_images(self.m._normalize_control_images([[t]], 1),
                                                          target_pixels=self.m._target_pixels(size))
                cl, cs = self.m.encode_condition_images(prepared)
            self.cache[pos] = (cond, cl, cs)
        return self.cache[pos]

    @torch.no_grad()
    def __call__(self, xw, sigma, pos):
        from extensions_built_in.diffusion_models.qwen_image_2.src.pipeline import run_transformer
        cond, cl, cs = self.cond(pos)
        t = torch.full((1,), float(sigma), device=self.dev, dtype=self.dtype)
        v = run_transformer(self.m.model, xw[None].to(self.dev, self.dtype), t, *cond,
                            condition_latents=cl, condition_shapes=cs)
        return v[0].float()
