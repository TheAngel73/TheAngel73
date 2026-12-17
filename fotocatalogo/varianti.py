"""Varianti di una foto: stesso nome più un suffisso scelto dall'utente (es. «IMG_1234bn.jpg»,
«IMG_1234 seppia.jpg», «IMG_1234-ai.jpg» accanto a «IMG_1234.jpg»). Nella griglia si vedono
come una foto sola, come le coppie JPG + RAW. La lista dei suffissi sta nelle impostazioni
(«variants») e vale per tutti i cataloghi."""
import catalogs

PREDEFINITI = ["bn", "seppia", "ai"]
SEPARATORI = " -_."              # fra il nome e il suffisso ci può essere uno di questi (o niente)
MAX = 20

_suffissi = None


def suffissi():
    """Suffissi in minuscolo, nell'ordine scelto dall'utente."""
    global _suffissi
    if _suffissi is None:
        v = catalogs.load_settings().get("variants")
        _suffissi = pulisci(v) if isinstance(v, list) else list(PREDEFINITI)
    return _suffissi


def pulisci(lista):
    out = []
    for s in lista:
        s = str(s).strip().strip(SEPARATORI).lower()
        if not s or s in out:
            continue
        if any(c in s for c in "/:\\") or len(s) > 30:
            raise ValueError(f"Suffisso non valido: «{s}»")
        out.append(s)
    return out[:MAX]


def salva(lista):
    global _suffissi
    nuovi = pulisci(lista)
    s = catalogs.load_settings()
    s["variants"] = nuovi
    catalogs.save_settings(s)
    _suffissi = nuovi
    return nuovi


def _candidati(stem, suff):
    """(nome di base, lunghezza della coda, posizione del suffisso) per ogni suffisso con cui
    finisce il nome. La coda comprende il separatore («IMG_1234 bn» → «IMG_1234», 3)."""
    for i, s in enumerate(suff):
        if len(stem) > len(s) and stem.endswith(s):
            base = stem[:-len(s)]
            if base and base[-1] in SEPARATORI:
                base = base[:-1]
            if base:
                yield base, len(stem) - len(base), i


def raggruppa(stems, suff=None, esiste=None):
    """stems: nomi senza estensione, in minuscolo, di una stessa cartella.
    Restituisce {stem: (nome di base, lunghezza della coda, posizione del suffisso)} solo per
    quelli che sono varianti. Un nome è variante se l'originale c'è, oppure se almeno due nomi
    hanno la stessa base (es. solo «…bn» e «…seppia»). Così «Shanghai.jpg» resta da solo:
    non esiste «Shangh.jpg». esiste(base): se c'è un file con quel nome (predefinito: è fra
    gli stems); serve al server per passare solo i nomi che finiscono con un suffisso."""
    suff = suffissi() if suff is None else suff
    if not suff:
        return {}
    if esiste is None:
        stems = set(stems)
        esiste = stems.__contains__
    cand, conta = {}, {}
    fine = tuple(suff)
    for st in stems:
        if not st.endswith(fine):          # quasi tutti: un solo controllo
            continue
        for base, coda, i in _candidati(st, suff):
            cand.setdefault(st, []).append((base, coda, i))
            conta[base] = conta.get(base, 0) + 1
    out = {}
    for st, opz in cand.items():
        # suffisso più lungo prima: «…seppia» non deve diventare «…seppi» + «a»
        for base, coda, i in sorted(opz, key=lambda o: -o[1]):
            if conta[base] >= 2 or esiste(base):
                out[st] = (base, coda, i)
                break
    return out
