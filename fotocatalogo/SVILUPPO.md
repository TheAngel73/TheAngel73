# Provinia — note per lo sviluppo

Per chi riprende il progetto, persone o assistenti, anche in una conversazione nuova.
Per l'uso dell'app vedi `LEGGIMI.md`; per le novità di ogni versione `NOVITA.md`. Qui:
architettura, decisioni (con i motivi), trappole già incontrate e come provare le modifiche.

## In breve

Catalogo foto per **macOS (Apple Silicon)** che sostituisce la Libreria di Lightroom Classic
per un archivio di circa **170 000 foto su un NAS**. Niente sviluppo o ritocco: quello si fa
in Photoshop. L'utente scrive in italiano: interfaccia, messaggi, commenti e commit sono **in
italiano**, con parole semplici e senza gergo.

- **Motore**: Python 3, **solo libreria standard** (Pillow solo nelle prove su Linux). Server
  HTTP locale su `127.0.0.1:8765`, database SQLite.
- **Interfaccia**: HTML, CSS e JavaScript senza framework, in `static/`.
- **App per Mac**: finestra WebKit in Swift (`mac/Provinia.swift`) più `mac/fcimg.swift`
  (ImageIO). Due modi di costruirla:
  - sul Mac: `Crea app.command` → `mac/crea_app.sh` (strumenti per sviluppatori; usa il
    `python3` del Mac). **Dopo ogni modifica l'utente rilancia `Crea app.command`.**
  - su GitHub, da condividere: vedi «App da condividere».
- Nome storico **FotoCatalogo**: restano la cartella `fotocatalogo/`, l'identificativo
  `local.fotocatalogo`, le variabili `FOTOCAT_*`, i suffissi dei file temporanei e il nome con
  cui macOS ricorda la finestra. Non cambiarli: si perderebbero permessi e impostazioni.
- Grafica dell'utente: icona sorgente `Provinia icona.png` (a tutto campo); da questa
  `mac/Provinia.icns` (ridotta a 824 px su 1024 con ombra, la griglia delle icone macOS),
  `static/icona.png` e `mac/avvio/icona.png`. Schermata di avvio e «Informazioni su»: la pagina
  animata `mac/avvio/index.html` in una finestrina WKWebView (classe `Splash`; la versione
  arriva nell'indirizzo, `#1.3`). Font **Inter**
  (`static/inter.woff2`, licenza OFL). Icone dell'interfaccia: SVG in `ICON` (`app.js`).

## Principi da non rompere

1. **I file delle foto si toccano solo su richiesta esplicita** (conversione, eliminazione,
   spostamento, rinomina, importazione). Tutto il resto è solo nel catalogo.
2. **Prima l'operazione sul disco, poi la verifica, poi il catalogo.** Si scrive su un file
   temporaneo nascosto, lo si controlla, poi si rinomina: se qualcosa fallisce l'originale è intatto.
3. **Cancellazioni**: `os.remove` sul NAS (finiscono nel suo cestino, se attivo), sempre con conferma.
4. **NAS scollegato**: non si segna niente come mancante e non si cancella niente.
5. **Ogni errore annulla la modifica in sospeso al database** (`rollback()` in `server.py`):
   senza, il catalogo resta occupato e tutto si blocca.
6. **Interfaccia leggibile** (revisione di dicembre 2026):
   - il testo bianco va su `--accent-fill` (`#2d6cc0`, contrasto 5,2:1), non su `--accent`
     (3,3:1), che resta per bordi, cornici e segni;
   - i controlli che si cliccano spesso (etichette, bandierine) hanno almeno 30 px di area utile;
   - le voci che cancellano stanno in fondo ai menu, dopo un separatore.

## File

| File | Ruolo |
|---|---|
| `server.py` | server HTTP, API, query della griglia (`build_query`, `list_photos`, `facets`), coppie JPG + RAW, pile, lavori in background (`Job`, `start_job`), lettura di GPS e dati di scatto |
| `catalog.py` | classe `Catalog`: schema, connessioni per thread, scansione, **sincronizzazione rapida** |
| `catalogs.py` | più cataloghi in `~/Documents/Provinia`, cataloghi **cifrati** (`hdiutil`), impostazioni |
| `annulla.py` | registro di Annulla / Ripeti |
| `lightroom.py` | importazione da `.lrcat` (da una copia temporanea) ed esportazione verso un catalogo |
| `varianti.py` | suffissi delle varianti (impostazioni) e regola per riconoscerle (`raggruppa`) |
| `gestione_file.py` | duplicati, elimina, sposta, rinomina, cartelle, recupero delle rinomine interrotte |
| `thumbs.py` | miniature (QuickLook/sips), coda con priorità (`Prefetcher`), piena risoluzione, `find_imghelper()` |
| `sviluppo.py` | regolazioni del pannello Base nei DNG: legge e scrive gli attributi `crs:` di Camera Raw nell'XMP (tag 700), sul posto nello spazio libero o in coda al file aggiornando il puntatore; poi rilegge e verifica |

| `conversione.py` / `esporta.py` / `salva.py` | RAW → DNG e PNG/TIFF/BMP/WebP… → JPEG (`TO_JPEG`, stesso elenco in app.js); esportazione JPEG; «raccolta così com'è» |
| `exif.py` | lettore EXIF minimale (data, dimensioni, GPS, dati di scatto), video MP4/MOV, nomi di fotocamere e obiettivi |
| `luoghi.py` | nome del luogo dalle coordinate (dati in `dati/`) |
| `static/app.js` | tutta l'interfaccia, in sezioni `// ====` |
| `static/mappa.js` | mappa dei luoghi (canvas, Mercatore, filtro per area) |
| `mac/Provinia.swift` | finestra, menu nativi, avvio del motore, trascinamento verso il Finder, ⌘C, ⌘Z |
| `mac/fcimg.swift` | `fcimg info` (metadati in JSON), `tojpeg`, `export` (ImageIO), `serve` (sviluppo dei RAW con Core Image), `apps` (le app per «Apri con», da `NSWorkspace`) |
| `strumenti/` | rigenerare i dati della mappa e dei luoghi (`crea_mappa.py`, `crea_luoghi.js`) |
| `../.github/workflows/provinia-mac.yml` | costruzione dell'app da condividere |

**Sviluppo vero (Core Image).** `fcimg serve` resta aperto (un solo processo, `thumbs.develop_render`,
richieste JSON una per riga) e tiene in memoria il `CIRAWFilter` dell'ultimo file: muovendo un
cursore non si rilegge il RAW dal NAS. Il `CIRAWFilter` si crea dai byte (`imageData`), non
dall'URL: con l'URL il file restava aperto sul NAS e Photoshop non riusciva ad aprirlo («errore di
disco» o «tipo di file non riconosciuto», solo per l'ultimo DNG sviluppato; la copia sulla Scrivania
si apriva). Esposizione e bilanciamento vanno nel `CIRAWFilter`; luci e
ombre con `CIHighlightShadowAdjust`; contrasto, bianchi, neri con una curva (`CIColorCurves` in sRGB);
texture e chiarezza con `CIUnsharpMask` (raggio piccolo/grande); poi vividezza e saturazione. I
coefficienti si tarano a occhio sul Mac confrontando con Camera Raw. Luci in negativo e Ombre in
positivo hanno in più una **curva globale** (in coda alla curva dei toni): tarata a dicembre 2026
su 5 coppie di JPEG allineati pixel per pixel, sviluppati da Provinia e da Photoshop con gli stessi
valori (Auto: luci −40…−62, ombre +28…+66). Scarto medio da 18 a 7 livelli su 255; dopo la curva la
saturazione coincide già (±5%), quindi vividezza e saturazione restano come sono. Restano diverse
le finestre bruciate (Camera Raw recupera le luci dai dati RAW) e un leggero alone scuro attorno ai
soggetti chiari su fondo nero, dovuto a `CIHighlightShadowAdjust`. `POST /api/develop/render`
{id, values, max} restituisce il JPEG. Nell'interfaccia (`devRender`) una richiesta alla volta e,
se i valori sono cambiati intanto, subito un'altra con gli ultimi; nel frattempo il filtro SVG `#dvf`
(`devPreview`) mostra la differenza dall'ultimo render arrivato (`DEV.base`). Su Linux senza fcimg
resta solo il filtro; per provare il giro: `FOTOCAT_DEVHELPER` = uno script che risponde «ok».

**Miniature delle foto regolate.** La colonna `devp` (1 = Provinia ha scritto le regolazioni
nel DNG) resta anche se poi il file cambia altrove: l'anteprima incorporata non segue le
regolazioni (Lightroom con ⌘S scrive solo i metadati), quindi per queste foto miniature,
anteprime e piena risoluzione si sviluppano con `fcimg serve` leggendo i valori dal file
(`thumbs._dev_values`); se non riesce, l'anteprima incorporata come prima. Le altre foto, anche
regolate in Lightroom, non cambiano (decodificare il RAW dal NAS per ogni miniatura sarebbe lento).
`develop_set` restituisce le nuove `versions` così la griglia ricarica la miniatura.

**Dove si vede lo sviluppo.** `devTarget()`: la vista singola in modo Sviluppo (`DEV.base`) o, nella
griglia, la foto in cima al pannello informazioni (`DEV.ibase`, render a ~2× la larghezza del pannello).
Il filtro `#dvf` sta fuori da `#loupe` (dentro un elemento nascosto WebKit potrebbe ignorarlo).

**Sviluppo automatico.** `fcimg serve` con `{"cmd": "stats"}` risponde `ok {json}`: istogramma
della luminanza (256 valori, sRGB) e saturazione media di uno sviluppo neutro a 640 px.
`sviluppo.auto_values` ne ricava i valori (coefficienti in `sviluppo.AUTO`): l'esposizione mescola
il 99° percentile (le parti illuminate del palco) e la media logaritmica delle parti non scure, con
un **ginocchio**: oltre +0,66 EV la correzione è smorzata (×0,29), come fa Lightroom, che anche su
una scena buiissima non va oltre +1,5/+2,4. Poi luci (legate all'esposizione data), ombre,
bianchi e neri da quanto finisce bruciato o chiuso. `POST /api/develop/auto` {ids}: una foto
subito, tante come lavoro (risultato `devauto`), ~0,4 s a foto.

Taratura (dicembre 2026), due giri. Primo: 25 DNG di un saggio con l'Auto di LR fatto a suo
tempo (`crs:AutoToneDigest` nell'XMP), esclusa una ritoccata a mano dopo l'Auto: l'XMP non
distingue l'Auto puro da un Auto ritoccato. Secondo, quello che vale: le 231 foto dello stesso
saggio con Auto di toni e bilanciamento rifatto in LR (processo 15.4). **Attenzione**: applicato
dalla Libreria, LR salva solo `crs:AutoTone="True"`/`WhiteBalance="Auto"` e nel catalogo `-999999`
(«da calcolare»); i numeri arrivano nel file solo dopo aver visto ogni foto nel modulo Sviluppo
e salvato i metadati. Coefficienti trovati con una discesa per coordinate sull'errore rispetto a
LR, più un vincolo: due istogrammi «normali» sintetici devono avere esposizione ≈ 0 (altrimenti
impara «+1,5 a tutto»). Risultato (rms / mediana): esposizione 0,38 / 0,21 EV (la dispersione di
LR è 0,57), luci 9,8 / 6, ombre 10 / 6, bianchi 13 / 6, neri 6,4 / 4. Luci, ombre e bianchi di LR
non seguono nulla di misurabile dall'istogramma: l'errore è pari alla loro dispersione; contrasto
e vividezza addirittura meglio fissi (5 e 15, `co_gain`/`vib_gain` a 0). Il confronto visivo si
fa sviluppando la stessa foto in Provinia con i valori di LR e con i nostri (stesso motore).
Terzo giro: 29 foto di natura (paesaggi, animali, drone DJI) con l'Auto di LR, pesate 4 volte
insieme alle 231 del saggio. Di giorno LR alza di più i bianchi e meno le ombre: con le sole foto
del palco le ombre sbagliavano di 21 e i bianchi di 26; dopo, natura (rms): esposizione 0,26 EV
(dispersione di LR 1,10), contrasto 1,1, luci 10, ombre 12, bianchi 23, neri 6,4; il palco resta
com'era. Le foto molto buie (scene quasi nere) vengono schiarite troppo, da LR come da noi.
`strumenti/taratura_auto.py` sul Mac stampa i due insiemi di valori e un JSON con le misure.

**Bilanciamento automatico.** `fcimg serve` con `{"cmd": "awb"}`: sviluppo a 240 px in RGB lineare,
colore medio di tutta la foto («mondo grigio», esclusi i pixel bruciati e i quasi neri), poi fino
a 5 passi di Newton su (mired, tinta) con lo jacobiano stimato sviluppando, finché blu−rosso e
verde−magenta (in log) sono ~0. Risponde `asShot` e `auto` in scala Core Image, che coincide con
quella di Camera Raw (0019: 3088/−2 contro 3100/−2 di LR): si scrivono così come sono, con
`crs:WhiteBalance="Auto"`. `sviluppo.auto_wb` (`AUTO_WB`) si avvicina per il 75% partendo da
«Come scattato» (in mired), resta 20 mired più caldo della media neutra (`warm`: LR fa così, di
giorno +600-1000 K) e applica i limiti che usa LR: tra 2850 e 7500 K (8 delle 29 foto di natura
erano a 7500), mai sotto 2850 K (il Tungsteno: 96
foto su 231 di LR erano lì), tinta tra 0 e +30 (174 a 0, nessuna negativa), passi di 50 K.
Taratura sulle 231 foto: pesare i pixel quasi neutri (prima idea) andava peggio di «Come
scattato»; la media semplice dà differenza da LR con mediana 5,8 mired (~±50 K a 3000 K), rms 21,
tinta rms 2. Varianti provate con `FCIMG_AWB_SIGMA` (quanto contano i pixel colorati; 1000 =
media semplice) e `FCIMG_AWB_POW` (peso dei pixel chiari; 0 = nessuno). I limiti vengono da un
saggio sotto luci da palco e confermati dalle foto di natura (mediana di giorno ~1 mired).

**Esportazione con lo sviluppo.** `esporta._export_one`: i DNG con regolazioni (`summary` non vuoto)
passano da `fcimg serve` con `meta` (EXIF/GPS/IPTC dell'originale, `nogps`) e `max`/`width`/`height`.
Valori non identici a Camera Raw (algoritmi Adobe non pubblici): stessi parametri, resa simile.

**Watermark nell'esportazione.** Opzione `wm` di `/api/export` ({path, corner tl/tr/bl/br,
size, opacity, margin} in %); `esporta.watermark_options` la controlla e la passa in frazioni a
`fcimg export` (`--watermark`, `--wm-*`) o a `fcimg serve` (`"wm"`, DNG con sviluppo). Regola unica
(struct `Watermark` in `fcimg.swift`, `_place_watermark` per Pillow, `place` nella finestra):
il lato più lungo del watermark = size × il lato corto della foto, distanza dal bordo = margin ×
il lato corto, senza mai uscire dalla foto; così orizzontali e verticali e ogni dimensione di
esportazione hanno lo stesso peso. Si disegna dopo la rotazione, sui pixel finali (CGContext con
`setAlpha`); l'immagine resta in memoria finché il file non cambia. Senza l'app (sips) non si può:
l'esportazione si ferma con un messaggio. Anteprima: `GET /api/watermark?path=` (solo estensioni
d'immagine, `WM_EXT`); scelta del file con il tipo `image` (`pick` in Swift e `pick_path`).

**Apri / Apri con.** ⌘E e il pulsante «Apri» usano l'app predefinita (`open`); «Apri con» elenca le app
di `fcimg apps` (`GET /api/openwith?id=`, poi `open -a`), «Altra app…» le fa scegliere con
`choose application` (osascript). Il comando `photoshop` resta per compatibilità ma non è più nei menu.

**Salvataggio ritardato.** `devChange` aggiorna subito `DEV.v` e accumula in `DS`; `devFlush` scrive
dopo 4 s di quiete, cambiando foto, uscendo dallo Sviluppo, prima di ⌘Z, incolla e reimposta, alla
chiusura della pagina (`pagehide`, fetch keepalive) e dall'app prima di uscire
(`applicationShouldTerminate` → `fc.devFlush()` con `callAsyncJavaScript`, al massimo 5 s).


## Dati

- **Cataloghi**: `~/Documents/Provinia/<Nome>/catalogo.db` e `miniature/`. Protetti:
  `<Nome>.sparsebundle` (AES-256), montati in `~/Library/Application Support/Provinia/sbloccati/`.
  La password non si salva; resta solo un'impronta PBKDF2 in memoria.
- **Impostazioni**: `~/Library/Application Support/Provinia/impostazioni.json`. **Registro**:
  `~/Library/Logs/Provinia.log` (anche gli errori dell'interfaccia, via `POST /api/clientlog`).
- **Schema** (`catalog.py`): `roots`, `folders`, `photos`, `collections` (`is_set`), `collection_photos`,
  `keywords` (albero), `photo_keywords`, `stacks` + `stack_photos`, `dir_state`, `meta`.
  `photos` ha anche `rotation`, GPS (`gps_lat`, `gps_lon`, `gps_read`, `place`) e dati di scatto
  (`cam`, `lens`, `focal`, `focal35`, `fnum`, `expo` in secondi, `iso`, `shot_read`) e `dev`
  (regolazioni dei DNG diverse dal predefinito, JSON; `''` = nessuna, NULL = da leggere: le legge
  il lavoro «Dati delle foto»; il file resta la fonte, `/api/develop` lo rilegge).
  **Colonna nuova** = aggiungerla sia in `SCHEMA` sia in `ADDED_COLUMNS` (i cataloghi esistenti la
  ricevono con `ALTER TABLE` all'apertura). `rating` resta solo per Lightroom: le stelle non sono
  nell'interfaccia (l'utente non le usa).
- Variabili per le prove: `FOTOCAT_DATA`, `FOTOCAT_BASE`, `FOTOCAT_PORT`, `FOTOCAT_HDIUTIL`,
  `FOTOCAT_DNG`, `FOTOCAT_IMGHELPER`, `FOTOCAT_TEST_THUMB_DELAY`.

## Meccanismi

**Griglia e miniature**
- **Due indirizzi**: l'interfaccia è su `localhost`, le immagini su `127.0.0.1` (`IMG_BASE`): il
  browser apre al massimo 6 collegamenti per indirizzo e i comandi non devono restare in coda
  dietro alle miniature. URL delle immagini con `?c=<uid catalogo>&v=<CRC di added_at|mtime|rotation>`.
- **Priorità delle miniature**: `/api/photos` dice per ogni foto se la miniatura è pronta (`th`);
  la griglia usa `<img>` solo per quelle pronte e chiede le altre con `POST /api/thumbs/want` (solo
  gli id sullo schermo, che sostituiscono la coda prioritaria). **Motivo**: WebKit non annulla le
  immagini che spariscono dalla pagina, e quelle della vista precedente restavano in coda.
  Miniature impossibili («non disponibili» per 5 min, `_unavailable`) non fermano più nulla.
- **NAS scollegato nella griglia**: `/api/photos` dà per ogni foto la cartella principale (`rt`);
  la cella ha `.offline` e il pallino se `rootOff(rt)` (stato `online` di `S.tree.roots`, lo stesso
  del pallino delle cartelle). Lo stato è nella chiave della cella: `checkRoots` e `loadTree`
  chiamano `render()` quando cambia.
- **File cancellati**: la sincronizzazione rapida guarda solo la data delle cartelle, che sul NAS
  non sempre cambia. Il client manda le foto sullo schermo a `POST /api/check` (dopo `render`, al
  massimo una volta al minuto per foto, di nuovo al `focus` e 6 s dopo: la cache SMB del Mac può
  mostrare ancora per qualche secondo il file appena tolto); il server fa `os.path.exists` e
  segna `missing` in un senso o nell'altro, saltando le radici non raggiungibili.
- **Confronto dei file** (`catalog.file_state`): data con 1 s di tolleranza (spostando sul NAS si
  perdono i decimali e il file sembrava cambiato) e, se il catalogo non aveva dimensione o data
  (foto da Lightroom), solo registrazione («fill»), senza rileggere né buttare miniature.
- **DNG cambiati in altre app**: `_apply_changes` mette `devp=1`, perché Camera Raw / Photoshop non
  sempre aggiorna l'anteprima incorporata; le miniature si sviluppano dal RAW con le regolazioni del
  file (`thumbs._dev_values`).
- **File cambiati** (salvati da un'altra app): il file della miniatura ha come nome solo l'id,
  quindi va buttato (`thumbs.drop_cached`) quando cambia il file; lo fa `Catalog.on_changed`,
  collegato in `open_catalog`, chiamato da `scan_root`, `_sync_dir` e `refresh_files` (stessa
  rilettura in `_apply_changes`: dimensione, data, metadati, `dev`). `open_photos` e `/api/paths` (il
  trascinamento fuori dall'app) ricordano le foto finite in altre app (`OPENED`, 12 h); il client, quando la finestra torna in primo piano
  (`focus`/`visibilitychange`), chiede `POST /api/refresh {opened: true}` subito e dopo 4 s (sul
  NAS la data arriva in ritardo); «Aggiorna anteprima» manda `{ids}`. La sincronizzazione rapida
  guarda la data delle cartelle: un file sovrascritto al suo posto può non cambiarla.
- **Rotazione**: solo nel catalogo, applicata a miniature ed esportazioni; il file non cambia.
- **Coppie JPG + RAW** (DNG + JPG ritoccato con lo stesso nome nella stessa cartella): con `pairs=1`
  `pair_map` legge **in un passaggio** JPG e RAW della vista e li abbina in Python; i RAW abbinati si
  escludono con `NOT IN`, il JPG porta `it.p = {id, x}`. Cache finché il catalogo non cambia
  (`PRAGMA data_version` + `total_changes`). **Mai una sottoquery correlata che ripete la condizione
  della vista**: con un set di 17 000 foto impiegava 100 s (ora 0,1 s).
  Interfaccia: `PAIR`; `selIds()` comprende i gemelli (etichette, raccolte, parole chiave, rotazione,
  sposta, elimina, trascina), `shownIds()` no (Photoshop, Finder, esportazione). `rename/one` con
  `with` rinomina la coppia.
- **Varianti** (`varianti.py`): stesso nome + un suffisso della lista (impostazioni, `variants`,
  predefiniti bn, seppia, ai; `GET/POST /api/variants`), attaccato o dopo ` -_.`. Regola di
  `raggruppa`: è variante se l'originale c'è **o** se almeno due nomi hanno la stessa base (così
  «Shanghai.jpg» non diventa variante di «Shangh»). Sempre in `pair_map`, nello stesso passaggio:
  il gruppo è originale (JPG, RAW, altri) + varianti nell'ordine della lista; davanti il JPG
  dell'originale, se no il JPG della prima variante, se no il primo file; `p` resta il RAW con lo
  stesso nome di quella davanti, gli altri vanno in `it.w = [{id, x, n, k}]` (`k` = suffisso, `''`
  per i file dell'originale). Interfaccia: `VARS`, `altsOf(it)` (tutte le versioni, per caption,
  pannello e vista ingrandita: `L.alt`, tasto V a giro). `rename_plan` usa la stessa regola: la
  variante prende lo stesso numero e tiene la sua coda («0001bn.jpg»); la rinomina libera dà a tutte
  il nuovo nome più il loro suffisso. Con 260 000 file finti (13% varianti) `pair_map` passa da
  ~0,8 a ~1,2 s la prima volta (poi in memoria): il filtro `endswith(tuple)` lascia passare solo i
  nomi che finiscono con un suffisso.
  **Filtro «Varianti»** (`var` = `*` o un suffisso): `variant_index()` trova le varianti di tutto il
  catalogo con la stessa regola (in memoria finché il catalogo non cambia, ~0,5 s su 260 000 file) e
  `build_query` mette `p.id IN (…)`; il conteggio in `facets`. Con il filtro attivo `pair_query`
  non raggruppa le varianti (si vedono loro), solo le coppie JPG + RAW.
- **Pile** (solo raccolte, non set): `stacks` (raccolta, copertina) e `stack_photos`. Nella raccolta
  `stack_hide` nasconde i componenti, `stack_badges` dà `it.s = {id, n}`; `scope=stack:N` mostra la
  pila. Una pila vale finché la copertina è nella raccolta. Etichette ecc. solo sulla copertina;
  togliere dalla raccolta toglie la pila intera (`withStacks`).
- Triangolino in alto a sinistra: formato (`fileType`; grigio = da convertire in JPEG), viola per le coppie e le varianti, blu per le pile.
- **Selezione che segue la vista** (`keepSelection`): cambiando cartella o raccolta si riselezionano
  le foto presenti anche lì (`ids_only`).
- Indicatore «Caricamento delle foto…» se la prima pagina tarda più di 350 ms.

**Filtri, ricerca e dati di scatto**
- Stato in `S.f` (+ `S.ftext` per le etichette leggibili), mandato in ogni `params()`. Pannello
  `#fpanel` (`renderFilters`): etichetta, bandierina, poi righe a tendina (`dd`) per formato, anno,
  luogo e dati di scatto; `GET /api/facets` conta ogni gruppo con gli altri filtri attivi ma senza
  il proprio. Filtri dei dati di scatto: `cam`, `lens` (uguale) e `focal`, `fnum`, `expo`, `iso`
  come `min-max` (fasce in `SHOT_BUCKETS`; focale = `COALESCE(focal35, focal)`). La ricerca libera
  guarda nome, luogo, fotocamera, obiettivo, parole chiave e cartella.
- **Lettura dei metadati**: all'importazione (`read_meta`, `shot_row`, `gps_done`) per JPEG e RAW
  TIFF; tutto il resto con il lavoro «Dati delle foto» (`start_gps_job` + `read_photo_data`: lettore
  interno, poi `fcimg info` sul Mac se mancano fotocamera, obiettivo o posizione). Interrompibile,
  riparte da dove era; cede il passo alle miniature (`wait_viewer_idle`) ma **al massimo 3 s**.
  Un file cambiato torna `shot_read=0`. Nomi uniformi: `exif.camera_name` (marchi in `MAKES`) e
  `lens_name` (decimali con il punto); `_normalize_shot` li ha sistemati una volta nei cataloghi.
- **Mappa e luoghi**: filtro `geo=sud,ovest,nord,est` (anche oltre il cambio di data), `GET /api/gps`.
  Contorni in `static/mondo*.json` da `strumenti/crea_mappa.py` (longitudini continue: senza,
  Russia e Figi disegnavano strisce). **Dopo averli rigenerati aumentare `MAP_DATA_V` in `mappa.js`**
  (Safari tiene i file statici in memoria). Nomi dei luoghi da `luoghi.py` (`photos.place`, ricalcolati
  cambiando `luoghi.VERSION`).

**Pannello informazioni**
- Nome + formato, data estesa, dati di scatto come display di fotocamera (`shotCard`), etichette con
  «＋», schede File e Posizione. Dati di scatto dal catalogo; dal file (`shooting_info`) solo se non
  ancora letti. **Istogramma** (`drawHisto`) dalla miniatura su canvas: serve il permesso CORS
  (`send_file` lo dà alle origini locali) e un indirizzo **distinto** da quello della griglia
  (`&histo=1`), perché WebKit riusa la miniatura già in cache senza permesso e la lettura fallisce.

**File e Lightroom**
- **Rinomina** (`gestione_file.rename`) in due passaggi su nomi temporanei, catalogo compreso; il
  `finally` rimette a posto il non completato; `recover_renames` completa quelle interrotte da una
  chiusura improvvisa. `rename_plan` controlla i conflitti su disco e catalogo. Il `.xmp` segue il file
  se nessun altro file ha lo stesso nome base (`keep_side`).
- **Duplicati**: candidati con la stessa dimensione (qualunque nome) o, per i file vuoti, lo stesso
  nome; conferma con SHA-1 (prima 256 KB, poi tutto). Lo stesso file raggiunto da due percorsi non
  conta (`st_ino`, `samefile`). Prima di eliminare, catalogo e pile passano alla copia tenuta (`_merge_into`).
- **Esportazione verso Lightroom** (`export_lrcat`): non si crea un catalogo da zero (oltre 130 tabelle,
  impostazioni di sviluppo per fotocamera). L'utente importa le foto con Lightroom 16; Provinia abbina
  per percorso e scrive `Adobe_images` (etichette con i nomi **italiani**, `pick`, `orientation`),
  parole chiave e raccolte/set, con id da `Adobe_entityIDCounter` e `genealogy` = `/` + cifre + id.
  Rifiuta con `.lrcat.lock`, copia di sicurezza prima, tutto in una transazione.

**Annulla e Ripeti** (`annulla.py`): registro in memoria (50 voci, per catalogo). `server.registra()`
va chiamata **prima** dell'operazione (o con `prima=` se è già fatta); ogni voce ha `fotografa()`, che
salva lo stato e restituisce `rimetti()`: `foto_colonne`, `tabella`, `pile`, `file` (rinomina o sposta
di nuovo con un lavoro). Ogni voce ricorda la vista (`_scope` aggiunto da `api()` a ogni POST) e le
foto: annullando l'interfaccia ci torna. Nell'app ⌘Z/⇧⌘Z vengono dal menu Modifica e restano quelli
del testo se si sta scrivendo (`fc.undoHere()`). La navigazione non entra nel registro (scelta dell'utente).

**Varie**
- **Sincronizzazione rapida** all'apertura: rilegge solo le cartelle con data cambiata (`dir_state`).
  Una foto è «mancante» solo se nella cartella non c'è **nessun** file con quel nome, qualunque estensione.
- **Cartelle raggiungibili**: `/api/roots/status` ogni 8 s, `isdir` con limite di 2 s.
- **Comandi condivisi** (`COMMANDS`): tastiera, tasto destro e menu nativi (`fc.cmd`). Nell'app le
  scorciatoie con ⌘ arrivano **dal menu nativo** (`!NATIVE`), per non eseguirle due volte.
- **Lavori in background**: `start_job`, `/api/jobs`; `onJobDone` reagisce in base alle chiavi del risultato.
- Barra superiore: menu `.menu.rich` (Libreria, Esporta), un solo menu aperto (`closeTopMenus`).
- Vista ingrandita: esposizione solo CSS (`brightness(2^(EV/2,2))`), striscia delle foto vicine
  (`STRIP`, ±60 foto), `openLoupe(i, alt)` per mostrare il RAW gemello o un componente della pila.
- Cursori disegnati a mano: la parte colorata la calcola `rangeFill` (WebKit non la disegna).

## Trappole di WebKit (la finestra dell'app usa il motore di Safari)

- Trascinando una miniatura **WebKit aggiunge il tipo `Files`**: le foto interne
  (`application/x-fc-photos`) hanno la precedenza (`isInternal`/`hasFiles`); `effectAllowed = "copyMove"`.
- **Ogni tasto gestito va consumato con `preventDefault()`**, altrimenti AppKit emette il suono d'avviso.
- **Trascinare verso il Finder = file veri**: il `dragstart` si annulla e Swift avvia un trascinamento
  nativo con i percorsi di `POST /api/paths` (solo `.copy`). Aggiungere file al trascinamento di
  WebKit non funziona (il Finder crea un `.textClipping`).
- **Mai `overflow: hidden` su `#topbar`**: i menu si aprono sotto la barra e verrebbero tagliati.
  `isVisible()` di Playwright non se ne accorge: controllare con uno screenshot.
- WebKit non annulla le immagini tolte dalla pagina e riusa la cache anche quando serve il permesso
  CORS (vedi miniature e istogramma). In un box con `aspect-ratio` le altezze in percentuale sono
  inaffidabili: usare px.
- `<dialog>` richiede macOS 12.3 (`LSMinimumSystemVersion`).

## Strumenti di macOS usati (sul Linux di sviluppo non ci sono)

`qlmanage` e `sips` (miniature), `hdiutil` (cataloghi cifrati), `osascript` (scelte dal browser),
`open` (Photoshop con `-b com.adobe.Photoshop`, Finder), Adobe DNG Converter
(`… -c -p1 -d <dir> -o <nome> <file>`), `swiftc`, `codesign`, `xattr`.

## App da condividere (costruita su GitHub)

- Workflow «Provinia per Mac»: su `macos-15` scarica Python 3.12 (python-build-standalone,
  `aarch64-apple-darwin-install_only_stripped`), lancia `crea_app.sh --senza-domande --python DIR`,
  prova il motore con quel Python (`PYTHONDONTWRITEBYTECODE=1`: niente `.pyc` dentro l'app, o la
  firma non vale più) e allega `Provinia-<VERSIONE>-AppleSilicon.zip` alla release. Parte anche a ogni
  invio sul ramo di sviluppo che tocca `fotocatalogo/mac/` (verifica che lo Swift compili).
- `Provinia.swift` usa il Python dentro l'app se c'è (togliendogli la quarantena), altrimenti quello del Mac.
- **Solo Apple Silicon**, firma ad hoc: chi scarica fa **Apri comunque** una volta. Con l'Apple
  Developer Program si potrebbe firmare e notarizzare nello stesso workflow.

## Versioni e rilascio

- Il numero in «Informazioni su» viene da `VERSIONE`; la build è la data di costruzione. Ogni
  versione ha un paragrafo in `NOVITA.md`, scritto per chi usa l'app.
- Si lavora sul ramo `claude/charming-gauss-qk1g5w`. **Rilascio** (la sessione non può creare tag
  né scrivere su `main`):
  1. su richiesta dell'utente: `VERSIONE` e `NOVITA.md`;
  2. richiesta di unione verso `main` con `gh api … /pulls`;
  3. l'utente la unisce e **poi** pubblica la release `vX.Y` su `main` (prima no: il tag
     punterebbe al `main` vecchio);
  4. controllare con `gh api …/git/refs/tags` e che lo zip sia allegato; riallineare il ramo
     (`git merge --ff-only origin/main`).

## Manuale in PDF

`Manuale di Provinia.pdf` (per chi usa l'app, breve) si scrive in `manuale/manuale.html` e si crea
con `node manuale/crea_pdf.js` (Playwright con Chromium; per unire la copertina servono `pdfunite`
o `pypdf`). Versione e mese vengono da `VERSIONE` e dalla data. Ad ogni rilascio: aggiornare il
manuale se le funzioni sono cambiate e rigenerare il PDF.

## Come provare le modifiche

Si sviluppa su **Linux** senza Mac: tutto si prova tranne gli strumenti di macOS e lo Swift (che
però il workflow compila).

- **Motore isolato**: `FOTOCAT_DATA=… FOTOCAT_BASE=… FOTOCAT_PORT=… python3 server.py --no-browser`,
  poi `curl` con un `timeout`. Foto di prova generate con Pillow (anche con EXIF veri:
  `Image.Exif` + `IFDRational`). Attenzione: all'apertura parte «Dati delle foto», che può
  sovrascrivere dati scritti a mano nel database mentre gira.
- **Simulazioni**: finto `hdiutil` (`FOTOCAT_HDIUTIL`), finto DNG Converter (`FOTOCAT_DNG`), finto
  catalogo Lightroom; `FOTOCAT_TEST_THUMB_DELAY=0.6` rallenta le miniature come su un NAS.
- **Prestazioni**: provare sempre con un catalogo grande (170 000 foto finte, raccolte e set da
  migliaia): problemi come quello delle coppie JPG + RAW non si vedono con 200 foto.
- **Interfaccia**: Playwright con Chromium, schermate vere (anche dei dialoghi e dei menu). Chromium
  non riproduce cache e annullamenti di WebKit: in quei casi chiedere la prova sul Mac.
- Operazioni sui file: provare nomi che si sovrappongono, file esistenti, voci mancanti, interruzioni
  a metà, NAS assente.

## Idee non ancora fatte

- sigla della provincia nei nomi dei luoghi (servono i codici ISTAT);
- la mappa non «gira» oltre la linea del cambio di data (⇧ + trascina dai due lati);
- scrivere la rotazione dentro i JPEG (solo l'etichetta di orientamento), su richiesta;
- trascinare cartelle intere nell'albero; un pulsante «Importa…» con selezione dei file
  (in WKWebView serve `runOpenPanelWith`);
- raccolte smart; trascinamento verso il Finder anche nel browser;
- «Apri con» per i DNG verso app che non leggono le regolazioni `crs:` (Affinity Photo,
  Pixelmator Pro…): passare un TIFF sviluppato con le modifiche (come «Modifica in» di Lightroom);
- sviluppo dei JPG (per ora non serve all'utente): crs: nell'XMP del JPEG (segmento APP1, max 64 KB; i pixel non
  si toccano), render con Core Image dall'immagine già sviluppata (CIExposureAdjust ecc. invece
  del filtro RAW). Temperatura e Tinta per i JPG in Camera Raw sono relative (−100…+100), non
  in Kelvin: il pannello va adattato. L'Auto va ritarato su JPG con l'Auto di Lightroom (valori
  molto più piccoli). Per le coppie JPG + DNG si continua a sviluppare il DNG (il JPG di solito è
  già ritoccato): serve soprattutto per i JPG senza RAW (drone, telefono, foto vecchie).
