"""Sviluppo dei DNG: le regolazioni del pannello Base di Camera Raw, lette e scritte nel DNG.

Camera Raw e Lightroom salvano le regolazioni di un DNG dentro il file stesso, nella sezione
XMP (tag TIFF 700 della prima IFD), con attributi come crs:Exposure2012="+0.08". Provinia usa
gli stessi nomi e gli stessi valori: Photoshop ritrova i cursori dove li hai messi e viceversa
(in Lightroom: «Leggi metadati dal file»). I pixel del RAW non si toccano mai.

Si modificano solo gli attributi di BASE nella descrizione principale; tutto il resto che
Camera Raw ha scritto (ritaglio, curve, nitidezza, maschere, profilo…) resta com'è.

Scrittura: l'XMP di Adobe è l'ultimo blocco del file con qualche KB di spazio vuoto, quindi
di solito si riscrive sul posto senza spostare nulla. Se non ci sta, il nuovo XMP va in coda
al file e si aggiorna il puntatore nel tag 700 (12 byte). Poi si rilegge e si controlla.
"""
import datetime
import os
import re
import struct

CRS_NS = "http://ns.adobe.com/camera-raw-settings/1.0/"

# chiave Camera Raw -> (minimo, massimo, decimali, predefinito)
BASE = {
    "Temperature": (2000, 50000, 0, None), "Tint": (-150, 150, 0, None),
    "Exposure2012": (-5, 5, 2, 0), "Contrast2012": (-100, 100, 0, 0),
    "Highlights2012": (-100, 100, 0, 0), "Shadows2012": (-100, 100, 0, 0),
    "Whites2012": (-100, 100, 0, 0), "Blacks2012": (-100, 100, 0, 0),
    "Texture": (-100, 100, 0, 0), "Clarity2012": (-100, 100, 0, 0), "Dehaze": (-100, 100, 0, 0),
    "Vibrance": (-100, 100, 0, 0), "Saturation": (-100, 100, 0, 0),
}
# bilanciamento del bianco: i valori predefiniti di Camera Raw per i RAW
WB_PRESETS = {"Daylight": (5500, 10), "Cloudy": (6500, 10), "Shade": (7500, 10),
              "Tungsten": (2850, 0), "Fluorescent": (3800, 21), "Flash": (5500, 0)}
WB_NAMES = ("As Shot", "Auto", "Custom") + tuple(WB_PRESETS)
KEYS = ("WhiteBalance",) + tuple(BASE) + ("ConvertToGrayscale",)


# Trattamento colore / bianco e nero: in Camera Raw lo decide il profilo (crs:Look). Questi
# sono i blocchi che scrivono Camera Raw e Lightroom per «Adobe Color» e «Adobe Monochrome».
LOOK_COLOR = """   <crs:Look>
    <rdf:Description
     crs:Name="Adobe Color"
     crs:Amount="1"
     crs:UUID="B952C231111CD8E0ECCF14B86BAA7077"
     crs:SupportsAmount="false"
     crs:SupportsMonochrome="false"
     crs:SupportsOutputReferred="false"
     crs:Copyright="© 2018 Adobe Systems, Inc.">
    <crs:Group>
     <rdf:Alt>
      <rdf:li xml:lang="x-default">Profiles</rdf:li>
     </rdf:Alt>
    </crs:Group>
    <crs:Parameters>
     <rdf:Description
      crs:Version="19.0.1"
      crs:ProcessVersion="15.4"
      crs:ConvertToGrayscale="False"
      crs:CameraProfile="Adobe Standard"
      crs:LookTable="E1095149FDB39D7A057BAB208837E2E1">
     <crs:ToneCurvePV2012>
      <rdf:Seq>
       <rdf:li>0, 0</rdf:li>
       <rdf:li>22, 16</rdf:li>
       <rdf:li>40, 35</rdf:li>
       <rdf:li>127, 127</rdf:li>
       <rdf:li>224, 230</rdf:li>
       <rdf:li>240, 246</rdf:li>
       <rdf:li>255, 255</rdf:li>
      </rdf:Seq>
     </crs:ToneCurvePV2012>
     <crs:ToneCurvePV2012Red>
      <rdf:Seq>
       <rdf:li>0, 0</rdf:li>
       <rdf:li>255, 255</rdf:li>
      </rdf:Seq>
     </crs:ToneCurvePV2012Red>
     <crs:ToneCurvePV2012Green>
      <rdf:Seq>
       <rdf:li>0, 0</rdf:li>
       <rdf:li>255, 255</rdf:li>
      </rdf:Seq>
     </crs:ToneCurvePV2012Green>
     <crs:ToneCurvePV2012Blue>
      <rdf:Seq>
       <rdf:li>0, 0</rdf:li>
       <rdf:li>255, 255</rdf:li>
      </rdf:Seq>
     </crs:ToneCurvePV2012Blue>
     </rdf:Description>
    </crs:Parameters>
    </rdf:Description>
   </crs:Look>
"""
LOOK_MONO = """   <crs:Look>
    <rdf:Description
     crs:Name="Adobe Monochrome"
     crs:Amount="1"
     crs:UUID="0CFE8F8AB5F63B2A73CE0B0077D20817"
     crs:SupportsAmount="false"
     crs:SupportsMonochrome="false"
     crs:SupportsOutputReferred="false"
     crs:Copyright="© 2018 Adobe Systems, Inc.">
    <crs:Group>
     <rdf:Alt>
      <rdf:li xml:lang="x-default">Profiles</rdf:li>
     </rdf:Alt>
    </crs:Group>
    <crs:Parameters>
     <rdf:Description
      crs:Version="19.0"
      crs:ProcessVersion="15.4"
      crs:Clarity2012="+8"
      crs:ConvertToGrayscale="True"
      crs:CameraProfile="Adobe Standard"
      crs:LookTable="73ED6C18DDE909DD7EA2D771F5AC282D">
     <crs:ToneCurvePV2012>
      <rdf:Seq>
       <rdf:li>0, 0</rdf:li>
       <rdf:li>64, 56</rdf:li>
       <rdf:li>128, 128</rdf:li>
       <rdf:li>192, 197</rdf:li>
       <rdf:li>255, 255</rdf:li>
      </rdf:Seq>
     </crs:ToneCurvePV2012>
     <crs:ToneCurvePV2012Red>
      <rdf:Seq>
       <rdf:li>0, 0</rdf:li>
       <rdf:li>255, 255</rdf:li>
      </rdf:Seq>
     </crs:ToneCurvePV2012Red>
     <crs:ToneCurvePV2012Green>
      <rdf:Seq>
       <rdf:li>0, 0</rdf:li>
       <rdf:li>255, 255</rdf:li>
      </rdf:Seq>
     </crs:ToneCurvePV2012Green>
     <crs:ToneCurvePV2012Blue>
      <rdf:Seq>
       <rdf:li>0, 0</rdf:li>
       <rdf:li>255, 255</rdf:li>
      </rdf:Seq>
     </crs:ToneCurvePV2012Blue>
     </rdf:Description>
    </crs:Parameters>
    </rdf:Description>
   </crs:Look>
"""
LOOK_RE = re.compile(r"[ \t]*<crs:Look>.*?</crs:Look>\n?", re.S)


class DevError(Exception):
    pass


# ---------------------------------------------------------------- dove sta l'XMP nel DNG
def _xmp_entry(f):
    """(endian, posizione della voce 700 nella IFD0, conteggio, offset) oppure None."""
    f.seek(0)
    head = f.read(8)
    if head[:4] not in (b"II*\0", b"MM\0*"):
        raise DevError("non è un DNG valido")
    e = "<" if head[:2] == b"II" else ">"
    ifd = struct.unpack(e + "I", head[4:8])[0]
    f.seek(ifd)
    n = struct.unpack(e + "H", f.read(2))[0]
    data = f.read(12 * n)
    for k in range(n):
        tag, typ, count, value = struct.unpack_from(e + "HHII", data, 12 * k)
        if tag == 700:
            if typ not in (1, 7) or count <= 4:
                raise DevError("sezione XMP in un formato non previsto")
            return e, ifd + 2 + 12 * k, count, value
    return None


def _read_packet(path):
    with open(path, "rb") as f:
        entry = _xmp_entry(f)
        if not entry:
            return None, None
        _, _, count, offset = entry
        f.seek(offset)
        return f.read(count), entry


# ---------------------------------------------------------------- lettura
def _main_tag(xml):
    """(inizio, fine) del tag di apertura della descrizione principale con le regolazioni:
    quella che dichiara crs, altrimenti la prima. Le descrizioni annidate (es. crs:Look) no."""
    tags = list(re.finditer(r"<rdf:Description\b[^>]*>", xml))
    if not tags:
        raise DevError("sezione XMP senza descrizione")
    for m in tags:
        if "xmlns:crs=" in m.group(0):
            return m.span()
    return tags[0].span()


def _attr(tag, key):
    m = re.search(r'\scrs:%s="([^"]*)"' % key, tag)
    return m.group(1) if m else None


def _element(xml, key):
    """Valore scritto come elemento (<crs:Exposure2012>0</crs:Exposure2012>), fuori da crs:Look."""
    body = re.sub(r"<crs:Look>.*?</crs:Look>", "", xml, flags=re.S)
    m = re.search(r"<crs:%s>([^<]*)</crs:%s>" % (key, key), body)
    return m.group(1) if m else None


def _parse(raw):
    if raw is None:
        return None
    try:
        return float(raw)
    except ValueError:
        return None


def settings_from_xml(xml):
    a, b = _main_tag(xml)
    tag = xml[a:b]

    def get(k):
        v = _attr(tag, k)
        return v if v is not None else _element(xml, k)
    out = {"WhiteBalance": get("WhiteBalance") or "As Shot"}
    for k in BASE:
        out[k] = _parse(get(k))
    look = LOOK_RE.search(xml)
    # con un profilo (crs:Look) decide quello, come in Camera Raw
    out["ConvertToGrayscale"] = ('crs:ConvertToGrayscale="True"' in look.group(0) if look
                                 else (get("ConvertToGrayscale") or "").lower() == "true")
    out["HasSettings"] = (get("HasSettings") or "").lower() == "true"
    return out


def read(path):
    """Regolazioni del pannello Base (None dove non c'è il valore) e `writable`."""
    packet, _ = _read_packet(path)
    if packet is None:
        return {"writable": False, "WhiteBalance": "As Shot", **{k: None for k in BASE},
                "ConvertToGrayscale": False, "HasSettings": False}
    xml = packet.decode("utf-8", "replace")
    out = settings_from_xml(xml)
    out["writable"] = True
    return out


def summary(s):
    """Solo ciò che si discosta dal predefinito (per il catalogo e il filtro «Modificate»);
    {} se la foto non è stata sviluppata."""
    if not s or not s.get("HasSettings"):
        return {}
    out = {}
    if s.get("WhiteBalance") not in (None, "As Shot"):
        out["WhiteBalance"] = s["WhiteBalance"]
        for k in ("Temperature", "Tint"):
            if s.get(k) is not None:
                out[k] = s[k]
    for k, (_, _, _, default) in BASE.items():
        if default is not None and s.get(k) not in (None, default):
            out[k] = s[k]
    if s.get("ConvertToGrayscale"):
        out["ConvertToGrayscale"] = True
    return out


def read_summary(path):
    try:
        return summary(read(path))
    except (OSError, DevError, struct.error):
        return {}


# ---------------------------------------------------------------- scrittura
def _fmt(key, value):
    if key in ("WhiteBalance",):
        return str(value)
    if key == "ConvertToGrayscale":
        return "True" if value else "False"
    lo, hi, dec, _ = BASE[key]
    v = max(lo, min(hi, float(value)))
    if key == "Temperature":
        return str(int(round(v)))
    txt = f"{v:.{dec}f}" if dec else str(int(round(v)))
    if float(txt) == 0:
        return "0"
    return ("+" if float(txt) > 0 else "") + txt


def _set_in_tag(tag, key, value):
    """Mette (o toglie, con None) l'attributo crs:key nel tag di apertura."""
    pat = re.compile(r'(\s+)crs:%s="[^"]*"' % key)
    if value is None:
        return pat.sub("", tag, count=1)
    if pat.search(tag):
        return pat.sub(lambda m: f'{m.group(1)}crs:{key}="{value}"', tag, count=1)
    indent = re.search(r"\n(\s+)\S+=", tag)
    sep = "\n" + indent.group(1) if indent else " "
    end = -2 if tag.endswith("/>") else -1
    return tag[:end].rstrip() + f'{sep}crs:{key}="{value}"' + tag[end:]


def apply_to_xml(xml, values):
    """Nuovo testo XMP con `values` ({chiave: valore o None per toglierlo})."""
    a, b = _main_tag(xml)
    tag = xml[a:b]
    if "xmlns:crs=" not in tag:
        tag = tag[:-1].rstrip() + f'\n    xmlns:crs="{CRS_NS}"' + tag[-1:] if not tag.endswith("/>") \
            else tag[:-2].rstrip() + f'\n    xmlns:crs="{CRS_NS}"/>'
    body = xml[b:]
    values = dict(values)
    if "ConvertToGrayscale" in values:
        # come Camera Raw: il bianco e nero è il profilo «Adobe Monochrome»; tornando al colore
        # si rimette «Adobe Color» (solo se il profilo attuale è in bianco e nero)
        mono = bool(values.pop("ConvertToGrayscale"))
        tag = _set_in_tag(tag, "ConvertToGrayscale", None)
        look = LOOK_RE.search(body)
        is_mono = bool(look and 'crs:ConvertToGrayscale="True"' in look.group(0))
        new_look = LOOK_MONO if mono and not is_mono else LOOK_COLOR if not mono and is_mono else None
        if new_look and look:
            body = body[:look.start()] + new_look + body[look.end():]
        elif new_look:
            if tag.endswith("/>"):
                tag, body = tag[:-2].rstrip() + ">", "\n" + new_look + "  </rdf:Description>" + body
            else:
                body = "\n" + new_look.rstrip("\n") + body
    for key, value in values.items():
        txt = None if value is None else _fmt(key, value)
        el = re.compile(r"<crs:%s>[^<]*</crs:%s>" % (key, key))
        if _attr(tag, key) is None and el.search(re.sub(r"<crs:Look>.*?</crs:Look>", "", body, flags=re.S)):
            # scritto come elemento: si aggiorna lì (fuori da crs:Look, che viene prima o dopo)
            parts = re.split(r"(<crs:Look>.*?</crs:Look>)", body, flags=re.S)
            for i, p in enumerate(parts):
                if not p.startswith("<crs:Look>") and el.search(p):
                    parts[i] = el.sub("" if txt is None else f"<crs:{key}>{txt}</crs:{key}>", p, count=1)
                    break
            body = "".join(parts)
        else:
            tag = _set_in_tag(tag, key, txt)
    # perché Camera Raw consideri le regolazioni: versione del processo e «ha regolazioni»
    if _attr(tag, "ProcessVersion") is None and "<crs:ProcessVersion>" not in body:
        tag = _set_in_tag(tag, "ProcessVersion", "11.0")
    if _attr(tag, "Version") is None and "<crs:Version>" not in body:
        tag = _set_in_tag(tag, "Version", "15.4")
    if "<crs:HasSettings>" in body:
        body = re.sub(r"<crs:HasSettings>[^<]*</crs:HasSettings>", "<crs:HasSettings>True</crs:HasSettings>", body, count=1)
    else:
        tag = _set_in_tag(tag, "HasSettings", "True")
    now = datetime.datetime.now().astimezone().isoformat(timespec="seconds")
    out = xml[:a] + tag + body
    out = re.sub(r'xmp:MetadataDate="[^"]*"', f'xmp:MetadataDate="{now}"', out, count=1)
    return out


def _sync(f):
    """Scrive davvero su disco. Sui dischi di rete (SMB del NAS) macOS può rispondere a fsync
    con «Bad file descriptor» anche se i dati sono già scritti: lì basta il flush, e alla
    chiusura del file il NAS riceve tutto (la verifica che segue rilegge comunque il file)."""
    f.flush()
    try:
        os.fsync(f.fileno())
    except OSError:
        pass


def write(path, values):
    """Scrive le regolazioni nel DNG. `values`: {chiave: valore, o None per togliere}."""
    bad = [k for k in values if k not in KEYS]
    if bad:
        raise DevError("regolazione sconosciuta: " + ", ".join(bad))
    packet, entry = _read_packet(path)
    if packet is None:
        raise DevError("il DNG non ha la sezione XMP (riconvertilo con Adobe DNG Converter)")
    e, entry_pos, count, offset = entry
    text = packet.decode("utf-8")
    m1, m2 = text.find("<x:xmpmeta"), text.find("</x:xmpmeta>")
    if m1 < 0 or m2 < 0:
        raise DevError("sezione XMP non riconosciuta")
    m2 += len("</x:xmpmeta>")
    new_xml = apply_to_xml(text[m1:m2], values)
    before, after = text[:m1], text[m2:]
    # spazio vuoto dopo </x:xmpmeta> (prima di <?xpacket end): si allunga o si accorcia
    pad = re.match(r"\s*", after).group(0)
    rest = after[len(pad):]
    room = len(packet) - len((before + new_xml + rest).encode("utf-8"))
    st = os.stat(path)
    with open(path, "r+b") as f:
        if room >= 1:
            new = (before + new_xml + "\n" + " " * (room - 1) + rest).encode("utf-8")
            assert len(new) == len(packet)
            f.seek(offset)
            f.write(new)
        else:
            # non ci sta: nuovo XMP in coda al file (con 4 KB di spazio per le prossime volte)
            if not rest.startswith("<?xpacket end"):
                rest = '<?xpacket end="w"?>'
            if not before.startswith("<?xpacket begin"):
                before = '<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>\n'
            new = (before + new_xml + "\n" + " " * 4096 + "\n" + rest).encode("utf-8")
            f.seek(0, os.SEEK_END)
            end = f.tell()
            if end % 2:
                f.write(b"\0")
                end += 1
            f.write(new)
            _sync(f)
            f.seek(entry_pos + 4)
            f.write(struct.pack(e + "II", len(new), end))
        _sync(f)
    check = read(path)
    for k, v in values.items():
        got = check.get(k)
        if k == "ConvertToGrayscale":
            ok = got == bool(v)
        elif k == "WhiteBalance":
            ok = got == (v or "As Shot")
        else:
            ok = (got is None) if v is None else (got is not None and abs(got - float(_fmt(k, v))) < 1e-6)
        if not ok:
            raise DevError(f"verifica non riuscita dopo la scrittura ({k})")
    return check, st


def reset_values():
    """Valori per «Reimposta»: bilanciamento come scattato e tutti i cursori a zero."""
    v = {k: d for k, (_, _, _, d) in BASE.items()}
    v.update({"WhiteBalance": "As Shot", "ConvertToGrayscale": False})
    return v


# ---------------------------------------------------------------- sviluppo automatico
# Dalle misure di uno sviluppo neutro (fcimg serve, cmd «stats»: istogramma della luminanza in
# sRGB e saturazione media) calcola esposizione, contrasto, luci, ombre, bianchi, neri e
# vividezza, come fa «Auto» di Camera Raw. Pensato anche per il palco: l'esposizione si regola
# sulle parti illuminate (il fondo nero non conta), le luci si recuperano quanto serve a non
# bruciare i soggetti, le ombre si aprono in proporzione a quanto della foto resta scuro.
# Bilanciamento del bianco, texture, chiarezza e foschia non si toccano.
# I coefficienti (AUTO) si tarano confrontando con Lightroom: strumenti/taratura_auto.py.
AUTO = {
    # tarati sull'Auto di Lightroom (versione di processo 15.4) di 231 foto di un saggio e 29
    # di natura (paesaggi, animali, drone), queste pesate 4 volte (strumenti/taratura_auto.py).
    # Contrasto e vividezza di LR non seguono nulla di misurabile: meglio il loro valore
    # tipico (gain 0) che una formula.
    "hi_ref": 0.99,          # l'esposizione guarda le parti più illuminate…
    "hi_target": 0.89,       # …(luminanza lineare a cui portare il 99° percentile)
    "hi_weight": 0.38,       # …e la luminosità media delle parti non scure
    "dark_skip": 0.08,       # quota più scura della foto ignorata per la luminosità media
    "key_target": 0.147,
    "exp_min": -3.0, "exp_max": 4.0,
    "knee": 0.34, "knee_slope": 0.35,   # oltre il ginocchio la correzione è smorzata
    "clip_stops": 2.0,       # al massimo tanti stop sopra il bianco per il 99° percentile
    "hi_base": 88, "hi_per_stop": 10.5, "hi_per_ev": 30, "hi_max": 60,
    "sh_frac": 73, "sh_kick": 13.4, "sh_max": 58, "sh_dark": 0.14,
    "wh_base": 9, "wh_gain": 15, "wh_target": 0.89,
    "bl_base": 12.4, "bl_gain": 110,
    "co_base": 5.5, "co_target": 0.8, "co_gain": 0,
    "vib_base": 15, "vib_sat": 0.25, "vib_gain": 0,
}


def _lin(v):
    v = v / 255.0
    return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4


def _srgb(x):
    x = max(0.0, min(1.0, x))
    return 12.92 * x if x <= 0.0031308 else 1.055 * x ** (1 / 2.4) - 0.055


def auto_values(stats, current=None):
    """Valori del pannello Base calcolati dalle misure; `current` (le regolazioni attuali) dà
    ciò che l'automatico non tocca. Restituisce solo le chiavi da scrivere."""
    import math
    a = AUTO
    hist = stats["hist"]
    n = float(sum(hist)) or 1.0
    lin = [_lin(v) for v in range(256)]

    def pct(p):                      # luminanza lineare al percentile p (0-1)
        c = 0
        for v, k in enumerate(hist):
            c += k
            if c >= p * n:
                return lin[v]
        return lin[255]

    # esposizione: soprattutto le parti più illuminate (il fondo nero del palco non deve
    # schiarire la foto), un po' la media logaritmica delle parti non scure
    skip, acc, tot, c = a["dark_skip"] * n, 0.0, 0.0, 0.0
    for v, k in enumerate(hist):
        if not k:
            continue
        take = k if c >= skip else max(0.0, c + k - skip)
        c += k
        if take:
            acc += take * math.log(max(lin[v], 1e-4))
            tot += take
    key = math.exp(acc / tot) if tot else 0.18
    e_key = math.log2(a["key_target"] / max(key, 1e-4))
    e_hi = math.log2(a["hi_target"] / max(pct(a["hi_ref"]), 1e-4))
    e = a["hi_weight"] * e_hi + (1 - a["hi_weight"]) * e_key
    if e > a["knee"]:                # come Lightroom: le foto molto scure si schiariscono meno
        e = a["knee"] + (e - a["knee"]) * a["knee_slope"]
    p99 = pct(0.99)
    if p99 > 0:
        e = min(e, math.log2(2 ** a["clip_stops"] / p99))        # non bruciare troppo
    e = max(a["exp_min"], min(a["exp_max"], e))
    g = 2 ** e

    # luci: quanto le parti più chiare finiscono sopra il bianco
    over = math.log2(max(pct(0.995) * g, 1e-4))                 # stop sopra il bianco
    over = max(over, -2.0)
    hi = -max(0, min(a["hi_max"], round(a["hi_base"] + a["hi_per_stop"] * over + a["hi_per_ev"] * max(e, 0))))

    # ombre: la parte della foto che resta scura
    dark = sum(k for v, k in enumerate(hist) if lin[v] * g < a["sh_dark"]) / n
    sh = max(0, min(a["sh_max"], round(a["sh_frac"] * dark + a["sh_kick"] * min(1.0, dark * 10))))

    # bianchi e neri: gli estremi
    wh = max(-20, min(40, round(a["wh_base"] + a["wh_gain"] * (a["wh_target"] - _srgb(pct(0.998) * g)))))
    bl = -max(0, min(40, round(a["bl_base"] + a["bl_gain"] * _srgb(pct(0.005) * g))))

    # contrasto: poco, in base a quanto sono distanti i toni
    spread = _srgb(pct(0.9) * g) - _srgb(pct(0.1) * g)
    co = max(-15, min(20, round(a["co_base"] + (a["co_target"] - spread) * a["co_gain"])))

    gray = bool((current or {}).get("ConvertToGrayscale"))
    vib = 0 if gray else max(0, min(30, round(a["vib_base"] + (a["vib_sat"] - stats.get("sat", 0.25)) * a["vib_gain"])))
    return {"Exposure2012": round(e * 20) / 20, "Contrast2012": co, "Highlights2012": hi,
            "Shadows2012": sh, "Whites2012": wh, "Blacks2012": bl, "Vibrance": vib}


# Bilanciamento del bianco automatico (voce «Auto» del menu Bilanciamento, come in Camera Raw).
# fcimg (cmd «awb») cerca temperatura e tinta che rendono neutra la media della foto; qui si
# decide quanto avvicinarsi partendo da «Come scattato» (in mired, la scala in cui la
# temperatura si percepisce uniforme) e si applicano i limiti che usa Lightroom. Tarato su
# 231 foto di un saggio con il bilanciamento «Auto» di Lightroom (dicembre 2026): LR non va
# mai sotto 2850 K (il Tungsteno: 96 foto su 231 lì) né fuori da 0…+30 di tinta, a passi
# di 50 K (anche le 29 foto di natura: 8 al massimo di 7500 K). LR resta un po' più caldo
# della media neutra («warm», in mired: di giorno +600-1000 K). Differenza da LR: palco mediana
# ~5 mired (±50 K a 3000 K), natura ~1 mired; tinta ±2 al palco, ±6 in natura.
AUTO_WB = {"strength": 0.75, "warm": 20, "temp_min": 2850, "temp_max": 7500, "tint_min": 0,
           "tint_max": 30, "temp_step": 50}


def auto_wb(awb):
    """Valori da scrivere per il bilanciamento automatico, dalle misure di fcimg."""
    a = AUTO_WB
    t0, n0 = awb["asShot"]
    t1, n1 = awb["auto"]
    m0, m1 = 1e6 / max(t0, 1000), 1e6 / max(t1, 1000)
    temp = 1e6 / max(20.0, m0 + (m1 - m0) * a["strength"] - a["warm"])   # LR tiene un po' di calore
    temp = max(a["temp_min"], min(a["temp_max"], temp))
    tint = max(a["tint_min"], min(a["tint_max"], n0 + (n1 - n0) * a["strength"]))
    return {"WhiteBalance": "Auto", "Temperature": int(round(temp / a["temp_step"]) * a["temp_step"]),
            "Tint": int(round(tint))}
