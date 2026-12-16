# Novità di Provinia

Le versioni di Provinia, dalla più recente. Ogni versione si può scaricare dalla pagina
**Releases** del repository su GitHub; il numero della versione installata si legge in
**Provinia → Informazioni su Provinia**.

## 1.6.1 — in preparazione

- **Importazione trascinando i file** di nuovo funzionante: dalla 1.3 diceva «Importati N file»
  senza importare nulla (e al secondo tentativo si fermava a metà). Ora, se qualcosa va storto,
  l'elenco dei file non importati dice il perché.
- Le foto spostate o rinominate con Provinia hanno subito la miniatura: prima, se Provinia l'aveva
  cercata durante lo spostamento, restava il riquadro vuoto per qualche minuto.
- Le foto spostate trascinandole su una cartella non rifanno più la miniatura qualche minuto dopo:
  la 1.6 le credeva modificate perché la data del file, sul NAS, perdeva i decimali.
- Un DNG regolato in Photoshop (Camera Raw) e salvato: tornando a Provinia miniatura e foto grande
  mostrano le nuove regolazioni. Prima restava la foto vecchia, perché Photoshop non sempre
  aggiorna l'anteprima dentro il DNG: ora Provinia la sviluppa lei dal RAW.
- Sincronizza su foto importate da Lightroom e mai sincronizzate registra dimensione e data senza
  rifare le miniature (la 1.6 le avrebbe rifatte tutte).
- Niente più «Errore nell'interfaccia» scrivendo in una finestra (es. «Nuova cartella») dopo aver
  aperto «Rinomina con nome e numero»: l'anteprima della rinomina restava attiva di nascosto.
- Sviluppo dei DNG più simile a Photoshop quando **Luci** è in negativo e **Ombre** in positivo
  (come fa l'Auto): ombre profonde più aperte e luci più contenute, invece della resa più contrastata
  e satura di prima.
- Ritocchi all'interfaccia:
  - pulsanti blu più leggibili;
  - bandierine e colori dell'etichetta più facili da cliccare;
  - l'intestazione della griglia dice anche quanti file ci sono quando le coppie JPG + RAW contano
    come una foto («397 foto (406 file)»), così il numero torna con quello della barra laterale.
- Vista ingrandita: pulsante **‹ Griglia** per tornare indietro e scelta **Adatta / 100%**.
- Menu col tasto destro e menu **Foto** più corti (rotazioni in «Ruota», impostazioni di sviluppo
  in «Sviluppo»); «Elimina…» sta in fondo, lontano dalle altre voci.
- Pannello informazioni: la cartella è nella scheda «File»; la scheda «Luogo dello scatto» compare
  solo per le foto con posizione.
- Una raccolta vuota spiega come aggiungere le foto.
- Non si possono più creare due raccolte (o set) con lo stesso nome nello stesso set, nemmeno
  trascinandone una dentro un set: Provinia avvisa e non la sposta.
- Le foto scartate hanno una ✕ rossa sulla miniatura.
- Con la finestra stretta i pannelli laterali si restringono e lasciano più spazio alla griglia.
- Testi secondari e icone grigie un po' più chiari; icone dello zoom delle miniature più grandi;
  con più foto selezionate la sezione dei comandi si chiama «Azioni».

## 1.6 — dicembre 2026

Lo **sviluppo automatico** dei DNG, tarato sulle scelte di Lightroom, anche su tante foto insieme;
in più le anteprime si aggiornano quando una foto viene ritoccata in un'altra app e la griglia
mostra quali foto sono su un NAS scollegato. I cataloghi della 1.5 si aprono senza fare nulla.

**Sviluppo**
- **Auto**: esposizione, contrasto, luci, ombre, bianchi, neri e vividezza calcolati dalla foto,
  come «Auto» di Lightroom e tarato sulle sue scelte con le 231 foto di un saggio. Pensato per il
  palco: l'esposizione segue le parti illuminate e il fondo nero resta nero. Dal pannello
  Sviluppo o, su tante foto insieme, dal tasto destro › Sviluppo › Auto (lavoro in background,
  ⌘Z annulla tutto).
- **Bilanciamento Auto**: voce «Auto» del menu Bilanciamento (o tasto destro › Sviluppo ›
  Bilanciamento automatico su tante foto), temperatura e tinta calcolate dalla foto, tarate
  anche queste sull'Auto di Lightroom.
- Con JPG e DNG accorpati, nella vista singola si sviluppa il DNG passando a lui (V): prima
  diceva sempre «Lo sviluppo è disponibile per i DNG».
- Con più foto selezionate, il pannello a destra ha una sezione **Sviluppo**: Auto, Bilanciamento
  auto, Incolla impostazioni e Reimposta su tutti i DNG selezionati.
- La foto in cima al pannello informazioni si aggiorna uscendo dal modo Sviluppo.
- **Esportazione JPG con lo sviluppo**: i DNG regolati in Provinia si esportano già sviluppati,
  con i metadati della foto.

**NAS scollegato e file cancellati**
- Le foto di una cartella non raggiungibile hanno nella griglia il pallino rosso (come
  nell'elenco delle cartelle) e la miniatura attenuata; tornano normali quando il NAS si ricollega.

- Le foto cancellate dal NAS (anche con Provinia aperta) vengono segnate **⚠ mancante**, con la
  miniatura attenuata, appena compaiono sullo schermo o tornando alla finestra, in qualsiasi
  raccolta. Prima se ne accorgeva solo la sincronizzazione, che sul NAS a volte non le vedeva.

**Foto modificate in altre app**
- Una foto aperta con Apri / Apri con (o trascinata su un'app), ritoccata (per esempio in
  Photoshop) e salvata: tornando a Provinia miniatura e anteprima si aggiornano da sole. Prima restava quella vecchia.
- Tasto destro › **Aggiorna anteprima** (anche nel menu Foto) per ricontrollare a mano le foto
  selezionate.
- **Sincronizza** rinnova anche le miniature dei file cambiati, non solo di quelli nuovi.

## 1.5 — dicembre 2026

Una versione dedicata allo **sviluppo dei DNG**: i cursori del pannello Base di Camera Raw
dentro Provinia, salvati nel file e visti sulla foto grande. I cataloghi della 1.4 si aprono
senza fare nulla (alla prima apertura il lavoro «Dati delle foto» legge le regolazioni dei DNG).

**Sviluppo dei DNG**
- Nel pannello informazioni la sezione **Sviluppo** (chiusa di default): colore o bianco e nero,
  bilanciamento del bianco, temperatura e tinta, esposizione, contrasto, luci, ombre, bianchi,
  neri, texture, chiarezza, rimozione foschia, vividezza e saturazione.
- Le regolazioni si salvano **dentro il DNG** con i nomi di Camera Raw: aprendo la foto in
  Photoshop i cursori sono già lì, e viceversa (in Lightroom: Metadati › Leggi metadati dal file).
  I pixel del RAW non vengono toccati.
- **Modo Sviluppo** nella vista singola: tasto **D** o il pulsante **Sviluppa**; la foto grande e
  i cursori a destra, ← → per passare alle altre foto, Esc per uscire.
- La foto viene **sviluppata davvero dal RAW** con Core Image di macOS (a piena risoluzione
  ingrandendo al 100%); mentre trascini risponde subito con un'anteprima approssimata. La resa
  è simile a Camera Raw, non identica.
- Anche nella griglia la foto in cima al pannello mostra le modifiche mentre muovi i cursori.
- **Valori a mano**: clic sul numero di un cursore, Invio per confermare, Tab per il successivo.
- Si salva nel DNG qualche secondo dopo l'ultima modifica (o cambiando foto, uscendo, chiudendo
  l'app), così il file sul NAS non si riscrive a ogni movimento. ⌘Z annulla.
- **Copia** (⇧⌘C), **Incolla** (⇧⌘V) e **Reimposta** le regolazioni, anche su tante foto insieme.
- **Miniature e anteprime** dei DNG regolati in Provinia mostrano le modifiche.
- Le foto regolate hanno un segno nella miniatura; nei **Filtri** «Sviluppo dei DNG: Modificati /
  Non modificati».

**Aprire le foto**
- Il pulsante **Apri** (⌘E) apre con l'app predefinita del Mac al posto di Photoshop.
- Tasto destro › **Apri con**: le app che aprono quel tipo di file, come nel Finder, più
  **Altra app…**; dal menu Foto › **Apri con…**.

**Raccolte**
- **Togli dalla raccolta** non chiede più conferma (i file non vengono toccati e ⌘Z rimette le
  foto). L'eliminazione dal disco resta con la sua conferma.

**Correzioni**
- I cataloghi protetti da password si aprono anche dopo una chiusura imprevista dell'app (prima:
  «File exists», da risolvere a mano).

## 1.4 — dicembre 2026

Una versione per il lavoro di tutti i giorni: si vede subito cosa ha ogni foto mentre le si
scorre, si convertono più formati e Provinia ha una veste nuova. I cataloghi della 1.3 si aprono
senza fare nulla.

**Vista singola**
- Nella barra in basso, accanto al nome, compaiono l'**etichetta di colore** e la bandierina
  (**Scelta** o **Scartata**): scorrendo le foto una per una si vede subito se ne hanno già una.
  Si aggiornano da sole con i tasti, il menu e ⌘Z.

**Conversione**
- Oltre ai PNG si convertono in JPEG anche **TIFF, BMP, WebP**, AVIF, JPEG 2000 e JPEG XL
  (qualità 92%, profilo colore e dati EXIF/GPS mantenuti). I TIFF con i livelli di Photoshop
  vengono saltati; la finestra avvisa che i TIFF a 16 bit diventano a 8 bit.
- Questi formati hanno un **triangolino grigio** nelle miniature: da convertire in JPEG.

**Dati di scatto**
- La focale equivalente (fotocamere APS-C come la D90, telefoni) è su una riga piccola sotto la
  focale e non copre più l'apertura.
- Gli obiettivi che la fotocamera descrive solo con focali e aperture si leggono meglio:
  «35 mm ƒ/1,8» invece di «35.0 mm f/1.8».

**Aspetto**
- **Nuova icona**.
- All'avvio e in **Informazioni su Provinia** una schermata animata al posto dell'immagine fissa.

## 1.3 — novembre 2026

Una versione dedicata a trovare le foto: filtri nuovi con i dati di scatto, una barra superiore
più ordinata e un pannello informazioni ridisegnato. I cataloghi della 1.2 si aprono senza fare
nulla.

**Filtri e ricerca**
- Un solo pulsante **Filtri** apre un pannello con etichetta, bandierina e righe a tendina per
  formato, anno, luogo e i **dati di scatto**: fotocamera, obiettivo, focale, apertura, tempo e
  ISO. Ogni voce mostra quante foto troverai, tenendo conto degli altri filtri; le liste lunghe
  hanno un campo per cercare.
- La ricerca trova anche fotocamera e obiettivo (es. «tamron», «D610»).
- I dati di scatto ora sono nel catalogo: per le foto già presenti li legge una volta, in
  background, il lavoro «Dati delle foto»; per quelle nuove arrivano subito. Nomi uniformi:
  lo stesso obiettivo non compare più due volte, i marchi hanno il nome breve.

**Barra superiore**
- Nuovo menu **Esporta**: foto selezionate o tutta la vista in JPEG, raccolta così com'è
  (originali con le cartelle), nel catalogo Lightroom.
- Menu **Libreria** con icone, gruppi, scorciatoie e un interruttore per «JPG e RAW insieme».

**Pannello informazioni**
- Nome con il formato accanto e data di scatto per esteso.
- Dati di scatto come sul display di una fotocamera (focale, apertura, tempo, ISO), poi
  fotocamera e obiettivo.
- **Istogramma** sotto l'anteprima.
- Raccolte e parole chiave come etichette con un «＋», schede «File» e «Posizione».
- È più veloce: i dati di scatto arrivano dal catalogo, senza leggere il file sul NAS.

**Altro**
- **Duplicati**: trova anche le copie identiche con **nomi diversi** (segnate «nomi diversi»
  nella revisione); lo stesso file raggiunto da due percorsi non viene mai proposto come copia.
- Raccolte e set molto grandi si aprono di nuovo subito: con JPG e RAW abbinati un set da
  migliaia di foto poteva impiegare minuti. Se una vista tarda, compare «Caricamento delle foto…».

## 1.2 — novembre 2026

Una versione per organizzare meglio le foto ritoccate e i montaggi, con Annulla e Ripeti e
un'app che si installa su qualsiasi Mac con processore Apple. I cataloghi della 1.1 si aprono
senza fare nulla: le tabelle nuove si aggiungono da sole.

**JPG ritoccati e montaggi**
- Un **JPG e un RAW con lo stesso nome** nella stessa cartella (es. il DNG e il JPG ritoccato)
  si vedono come una foto sola, con le etichette **JPG DNG** sulla miniatura. Nel pannello
  «Anche in DNG» apre il RAW; nella vista ingrandita il pulsante JPG/DNG o il tasto **V**
  passa dall'uno all'altro. Si spegne da **Libreria**.
- **Pile nelle raccolte**: il JPG di un montaggio e le foto di partenza diventano una pila
  (tasto destro › **Crea pila** o **⌘G**). Nella raccolta resta la copertina con il numero di
  foto; nel pannello e nella vista ingrandita le miniature dei componenti, e **Mostra le foto
  della pila** per lavorarci. Nelle cartelle e nelle altre raccolte le foto restano normali.
- **Triangolino** in alto a sinistra: viola per JPG + RAW, blu per le pile.

**Annulla e Ripeti**
- **⌘Z** annulla le ultime operazioni (fino a 50) e **⇧⌘Z** le rifà: etichette, bandierine,
  rotazioni, parole chiave, raccolte, pile, e anche **rinomine e spostamenti dei file**.
  Si torna nella cartella o raccolta dove era stata fatta l'operazione, con le foto selezionate.

**Griglia e vista ingrandita**
- Portando il mouse sulla barra in basso della vista ingrandita compare la **striscia delle
  foto vicine**, per saltare avanti o indietro in una serie; sparisce da sola.
- Sulle miniature il nome è a sinistra (troncato se lungo) e il **formato** sempre visibile a destra.
- Cambiando cartella o raccolta **restano selezionate** le foto presenti anche lì.
- Le stelle sono state tolte dall'interfaccia (i valori importati da Lightroom restano nel catalogo).

**Lightroom**
- **Esporta nel catalogo Lightroom…** (menu Libreria): in un catalogo in cui Lightroom ha già
  importato le foto, Provinia riporta etichette, bandierine, rotazioni, parole chiave, raccolte
  e set, dopo una copia di sicurezza. La finestra elenca le cartelle da importare in Lightroom.
- L'importazione riconosce le etichette di Lightroom in italiano («Rossa»…), che prima andavano perse.

**Installazione**
- Nella pagina **Releases** c'è l'app già pronta (`Provinia-1.2-AppleSilicon.zip`), con Python
  incluso: funziona su qualsiasi Mac con processore Apple, senza strumenti per sviluppatori.
  Al primo avvio: Impostazioni di Sistema › Privacy e sicurezza › **Apri comunque**.

## 1.1 — novembre 2026

Una versione dedicata all'aspetto e alla comodità d'uso: nessun cambiamento ai cataloghi,
che restano compatibili con la 1.0.

**Barra in alto e filtri**
- Con la finestra stretta i filtri (Luogo, Etichette, Bandierine, Anno, Formato) si
  raccolgono nel pulsante **Filtri**, con un pallino che dice quanti sono attivi.
- I filtri attivi compaiono sotto il titolo della vista come etichette azzurre: la ✕
  toglie solo quel filtro.
- Se nessuna foto corrisponde, il messaggio dice quali filtri la escludono e offre
  **Togli i filtri**.
- Può restare aperto un solo menu alla volta.

**Pannello informazioni**
- Anche il pannello di destra si allarga trascinandone il bordo (doppio clic: misura normale).
- L'anteprima segue le proporzioni della foto e non viene mai tagliata.
- Sotto il nome compare solo la cartella; un clic copia il percorso completo.
- **Apri in Photoshop** è il pulsante principale, con accanto le rotazioni a icona.

**Cartelle sul NAS**
- Il pallino verde/rosso si aggiorna da solo quando il NAS si collega o si scollega.
  Al ritorno compare per qualche secondo una spunta verde e le anteprime mancanti
  vengono create subito.

**Finestre, menu e dettagli**
- Icone disegnate in uno stile unico al posto dei simboli di testo.
- Le finestre di dialogo usano gli stessi controlli della barra in alto; quelle
  informative si chiudono con **Chiudi**.
- **Scorciatoie da tastiera** complete e raggruppate per argomento.
- La barra delle attività in basso mostra l'orario di fine; le attività riuscite
  spariscono da sole dopo un minuto, gli errori restano fino a **Pulisci**.
- I comandi che cancellano file sono in rosso anche nel menu Libreria.
- Vista ingrandita con sfondo nero pieno, frecce ‹ › rotonde e testo di aiuto che si
  attenua dopo qualche secondo.

## 1.0 — novembre 2026

La prima versione definitiva, che sostituisce la Libreria di Lightroom.

- **Catalogo** di cartelle, raccolte e set, parole chiave, stelle, etichette colore e
  bandierine, con **importazione dal catalogo di Lightroom**.
- **Griglia veloce** anche con oltre 170 000 foto, con anteprime create in ordine di
  priorità (prima quelle sullo schermo).
- **Vista ingrandita** con zoom fino alla piena risoluzione, rotazione e un **cursore dell'esposizione**
  solo per la visione (il file non cambia).
- **Pannello informazioni** con dati di scatto (fotocamera, obiettivo, focale, tempo,
  apertura, ISO), data dell'ultima modifica e **nome del luogo** dalle coordinate GPS.
- **Mappa dei luoghi**: le foto con posizione GPS sul mappamondo, filtro per area.
- **Gestione dei file**: rinomina (anche con un clic sul nome), sposta, elimina con
  conferma, trova duplicati, elimina tutte le scartate.
- **Conversione** RAW → DNG e PNG → JPEG, **esportazione in JPEG**, **Salva raccolta…**
  come struttura di cartelle.
- **App per Mac**: trascinamento nel Finder (copia), ⌘C per copiare le foto, menu nativi,
  più cataloghi con protezione a password.
- Aspetto scuro con accento blu, telaietti per le foto, pannello di sinistra allargabile.
