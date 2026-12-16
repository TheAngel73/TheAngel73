"""Esportazione in JPEG di foto, cartelle o raccolte.

Opzioni:
  mode    "long"  = bordo lungo (stessa dimensione massima per orizzontali e verticali)
          "width" = larghezza fissa, "height" = altezza fissa, "original" = dimensioni originali
  size    pixel (ignorato con "original"); le foto più piccole non vengono mai ingrandite
  quality 1-100
  nogps   toglie la posizione GPS dai dati EXIF
  dest    cartella di destinazione
  wm      watermark facoltativo: {"path": immagine (meglio un PNG trasparente),
          "corner": "tl" | "tr" | "bl" | "br", "size": % del lato corto della foto
          (il lato più lungo del watermark), "opacity": %, "margin": % del lato corto
          (distanza dal bordo)}. Si disegna solo nelle copie esportate.

Applica l'orientamento della fotocamera e la rotazione decisa nel catalogo. I DNG con
regolazioni di sviluppo (di Provinia, Camera Raw o Lightroom) si esportano sviluppati con
Core Image (fcimg serve), con le stesse dimensioni e gli stessi dati EXIF/GPS.
Il watermark (se richiesto) finisce solo nei file esportati.
I file originali non vengono mai toccati. Se nella destinazione esiste già un
file con lo stesso nome, il nuovo diventa "nome (2).jpg" e così via.
"""
import os
import sys

from catalog import VIDEO_EXT
import sviluppo
import thumbs

IS_MAC = sys.platform == "darwin"
LAST = {}
WM_EXT = (".png", ".jpg", ".jpeg", ".tif", ".tiff", ".gif", ".webp", ".heic", ".psd")
WM_CORNERS = ("tl", "tr", "bl", "br")


def watermark_options(opts):
    """Le opzioni del watermark controllate e in frazioni (0-1), o None se non richiesto."""
    wm = opts.get("wm")
    if not wm or not wm.get("path"):
        return None
    path = os.path.expanduser(str(wm["path"]).strip())
    if not os.path.isfile(path):
        raise RuntimeError(f"File del watermark non trovato: {path}")
    if not path.lower().endswith(WM_EXT):
        raise RuntimeError("Il watermark deve essere un'immagine (meglio un PNG con lo sfondo trasparente)")

    def pct(key, default, lo, hi):
        try:
            v = float(wm.get(key, default))
        except (TypeError, ValueError):
            v = default
        return max(lo, min(hi, v)) / 100

    return {"path": path, "corner": wm.get("corner") if wm.get("corner") in WM_CORNERS else "br",
            "size": pct("size", 20, 1, 100), "opacity": pct("opacity", 70, 0, 100),
            "margin": pct("margin", 3, 0, 30)}


def _place_watermark(w, h, mw, mh, wm):
    """Posizione e dimensioni del watermark (x, y dall'alto a sinistra, larghezza, altezza),
    con la stessa regola di fcimg."""
    short = min(w, h)
    m = round(short * wm["margin"])
    k = min(short * wm["size"] / max(mw, mh), (w - 2 * m) / mw, (h - 2 * m) / mh)
    if k <= 0:
        return None
    ww, hh = max(1, round(mw * k)), max(1, round(mh * k))
    x = m if wm["corner"].endswith("l") else w - m - ww
    y = m if wm["corner"].startswith("t") else h - m - hh
    return x, y, ww, hh


def _unique(folder, base):
    path = os.path.join(folder, base + ".jpg")
    n = 2
    while os.path.exists(path):
        path = os.path.join(folder, f"{base} ({n}).jpg")
        n += 1
    return path


def _is_jpeg(path):
    try:
        with open(path, "rb") as f:
            return os.path.getsize(path) > 100 and f.read(3) == b"\xff\xd8\xff"
    except OSError:
        return False


def _dev_values(src):
    """Regolazioni da applicare esportando un DNG (None: nessuna, o sviluppo non disponibile)."""
    if not src.lower().endswith(".dng") or not thumbs.find_devhelper():
        return None
    try:
        s = sviluppo.read(src)
    except (OSError, sviluppo.DevError):
        return None
    return {k: s[k] for k in sviluppo.KEYS} if sviluppo.summary(s) else None


def _export_one(src, dst, rot, opts):
    mode, size = opts["mode"], int(opts.get("size") or 0)
    q = max(1, min(100, int(opts.get("quality") or 90)))
    wm = opts.get("_wm")
    devv = _dev_values(src)
    if devv is not None:
        dim = {} if mode == "original" or not size else {"long": {"max_px": size}, "width": {"width": size},
                                                          "height": {"height": size}}[mode]
        if wm:
            dim["wm"] = wm
        if thumbs.develop_render(src, dst, devv, rot=rot, quality=q / 100, timeout=300, meta=True,
                                 nogps=bool(opts.get("nogps")), **dim) is None:
            return True
    helper = thumbs.find_imghelper()
    if helper:
        cmd = [helper, "export", src, dst, "--quality", f"{q / 100:.2f}", "--rotate", str(rot)]
        if mode != "original" and size:
            cmd += [{"long": "--max", "width": "--width", "height": "--height"}[mode], str(size)]
        if opts.get("nogps"):
            cmd.append("--nogps")
        if wm:
            cmd += ["--watermark", wm["path"], "--wm-corner", wm["corner"], "--wm-size", f"{wm['size']:.4f}",
                    "--wm-opacity", f"{wm['opacity']:.4f}", "--wm-margin", f"{wm['margin']:.4f}"]
        return thumbs._run(cmd, 300)
    if IS_MAC:
        # senza l'app (avvio dal browser): sips
        cmd = ["sips", "-s", "format", "jpeg", "-s", "formatOptions", str(q)]
        if mode != "original" and size:
            cmd += {"long": ["-Z", str(size)], "width": ["--resampleWidth", str(size)],
                    "height": ["--resampleHeight", str(size)]}[mode]
        if rot:
            cmd += ["-r", str(rot)]
        return thumbs._run(cmd + [src, "--out", dst], 300)
    try:                                   # solo per sviluppo, fuori da macOS
        from PIL import Image, ImageOps
        with Image.open(src) as im:
            exif = im.getexif()
            im = ImageOps.exif_transpose(im)
            if rot:
                im = im.rotate(-rot, expand=True)
            w, h = im.size
            scale = 1.0
            if mode == "long" and size:
                scale = min(1.0, size / max(w, h))
            elif mode == "width" and size:
                scale = min(1.0, size / w)
            elif mode == "height" and size:
                scale = min(1.0, size / h)
            if scale < 1:
                im = im.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.LANCZOS)
            if im.mode in ("RGBA", "LA", "P"):
                im = im.convert("RGBA")
                bg = Image.new("RGB", im.size, (255, 255, 255))
                bg.paste(im, mask=im.split()[3])
                im = bg
            if wm:
                im = im.convert("RGB")
                with Image.open(wm["path"]) as mark:
                    mark = ImageOps.exif_transpose(mark).convert("RGBA")
                    place = _place_watermark(im.width, im.height, mark.width, mark.height, wm)
                    if place:
                        x, y, ww, hh = place
                        mark = mark.resize((ww, hh), Image.LANCZOS)
                        alpha = mark.split()[3].point(lambda a: round(a * wm["opacity"]))
                        im.paste(mark, (x, y), alpha)
            exif[0x0112] = 1
            if opts.get("nogps") and 0x8825 in exif:
                del exif[0x8825]
            im.convert("RGB").save(dst, "JPEG", quality=q, exif=exif.tobytes())
        return True
    except Exception:  # noqa: BLE001
        return False


def export(cat, ids, opts, job):
    dest = os.path.expanduser(opts.get("dest") or "")
    if not dest or not os.path.isdir(dest):
        raise RuntimeError(f"Cartella di destinazione non trovata: {dest}")
    if opts.get("mode") not in ("long", "width", "height", "original"):
        raise RuntimeError("Modalità di ridimensionamento sconosciuta")
    opts = dict(opts, _wm=watermark_options(opts))
    if opts["_wm"] and IS_MAC and not thumbs.find_imghelper():
        raise RuntimeError("Il watermark si può aggiungere solo esportando dall'app Provinia")
    LAST.clear()
    LAST["dest"] = dest
    res = {"export": True, "esportate": 0, "byte": 0, "saltate": [], "errori": [], "dest": dest}
    job.update(0, f"Esportazione: 0 / {len(ids)}", total=len(ids))
    for n, pid in enumerate(ids, 1):
        if job.cancelled:
            break
        src = cat.photo_path(pid)
        name = os.path.basename(src or str(pid))
        base, ext = os.path.splitext(name)
        if ext.lower().lstrip(".") in VIDEO_EXT:
            res["saltate"].append([name, "è un video"])
        elif not src or not os.path.exists(src):
            res["saltate"].append([name, "file non trovato (il NAS è collegato?)"])
        else:
            dst = _unique(dest, base)
            tmp = os.path.join(dest, f".{base}.fotocatalogo-tmp.jpg")
            ok = _export_one(src, tmp, cat.rotation(pid), opts) and _is_jpeg(tmp)
            if ok:
                os.replace(tmp, dst)
                res["esportate"] += 1
                res["byte"] += os.path.getsize(dst)
            else:
                if os.path.exists(tmp):
                    os.remove(tmp)
                res["errori"].append([name, "esportazione non riuscita (" + ("foto o watermark non leggibili?)"
                                                                            if opts["_wm"] else "formato non leggibile?)")])
        job.update(n, f"Esportazione: {n} / {len(ids)}")
    res["interrotta"] = job.cancelled
    return res
