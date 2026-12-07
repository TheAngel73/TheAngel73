"""Taratura dello sviluppo automatico («Auto») confrontandolo con Lightroom.

Uso, nel Terminale del Mac, su DNG a cui è stato applicato «Auto» in Lightroom (con i
metadati salvati nel file, ⌘S):

    python3 strumenti/taratura_auto.py /percorso/foto1.dng /percorso/foto2.dng …

Per ogni foto stampa i valori di Lightroom, quelli che calcolerebbe Provinia e le misure dello
sviluppo neutro; in fondo un blocco JSON da mandare a chi tara i coefficienti (sviluppo.AUTO).
Anche il bilanciamento del bianco (sviluppo.AUTO_WB): per tararlo servono foto con il
bilanciamento «Auto» di Lightroom.
Serve fcimg dell'app: si cerca in /Applications/Provinia.app, altrimenti FOTOCAT_IMGHELPER.
"""
import json
import os
import subprocess
import sys

QUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(QUI))
import sviluppo  # noqa: E402

CHIAVI = ["Exposure2012", "Contrast2012", "Highlights2012", "Shadows2012", "Whites2012", "Blacks2012", "Vibrance"]
NOMI = ["Esp", "Contr", "Luci", "Ombre", "Bianchi", "Neri", "Vivid"]


def fcimg():
    for p in (os.environ.get("FOTOCAT_IMGHELPER"), "/Applications/Provinia.app/Contents/Resources/bin/fcimg",
              os.path.expanduser("~/Applications/Provinia.app/Contents/Resources/bin/fcimg")):
        if p and os.access(p, os.X_OK):
            return p
    sys.exit("fcimg non trovato: installa Provinia in Applicazioni o indica FOTOCAT_IMGHELPER")


def percentili(hist):
    n = float(sum(hist)) or 1.0
    out, c, want = {}, 0, [0.005, 0.1, 0.25, 0.5, 0.75, 0.9, 0.99, 0.995, 0.998]
    for v, k in enumerate(hist):
        c += k
        while want and c >= want[0] * n:
            out[f"p{want.pop(0) * 100:g}"] = v
    return out


def main(files):
    if not files:
        sys.exit(__doc__)
    r = subprocess.run([fcimg(), "stats", *files], capture_output=True)
    if r.returncode:
        sys.exit("fcimg stats non riuscito: " + r.stderr.decode(errors="replace"))
    misure = json.loads(r.stdout)
    righe, dati = [], []
    print(f"{'foto':28} {'':4} " + " ".join(f"{n:>7}" for n in NOMI))
    for f in files:
        st = misure.get(f) or {}
        if "hist" not in st:
            print(f"{os.path.basename(f):28} errore: {st.get('errore')}")
            continue
        lr = sviluppo.read(f)
        pv = sviluppo.auto_values(st, lr)
        nome = os.path.basename(f)[-28:]
        print(f"{nome:28} {'LR':4} " + " ".join(f"{(lr.get(k) or 0):>7g}" for k in CHIAVI))
        print(f"{'':28} {'Prov':4} " + " ".join(f"{pv[k]:>7g}" for k in CHIAVI))
        wb = sviluppo.auto_wb(st["awb"]) if "awb" in st else {}
        if wb:
            print(f"{'':28} Bilanciamento LR {lr.get('WhiteBalance')} {lr.get('Temperature') or 0:g}/{lr.get('Tint') or 0:+g}"
                  f" · come scattato {st['awb']['asShot'][0]:.0f}/{st['awb']['asShot'][1]:+.0f}"
                  f" · Provinia Auto {wb['Temperature']}/{wb['Tint']:+d}")
        dati.append({"foto": os.path.basename(f), "lr": {k: lr.get(k) for k in CHIAVI + ["WhiteBalance", "Temperature", "Tint"]},
                     "prov": pv, "awb": st.get("awb"),
                     "sat": round(st.get("sat", 0), 4), "perc": percentili(st["hist"]),
                     "hist": st["hist"]})
    print("\nDa copiare e mandare (tutto il blocco):")
    print(json.dumps(dati, separators=(",", ":")))


if __name__ == "__main__":
    main(sys.argv[1:])
