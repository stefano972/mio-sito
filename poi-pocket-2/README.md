# POI Pocket

Web app per i propri punti di interesse: tag, mappa, import/export GPX, KML e CSV, sincronizzazione su Google Drive.
Funziona nel browser del PC e si installa su Android. Non ha un server proprio: sono file statici, senza compilazione.

## Prova sul PC

- Linux: `sh avvia-linux.sh` nella cartella `poi-pocket-2`
- Windows: doppio clic su `avvia-windows.bat`

Serve Python 3. Si apre `http://localhost:8080`; se la pagina arriva prima del server, ricaricala.

Con un doppio clic su `index.html` funzionano elenco, tag e importazione, ma non Drive.
I POI importati in quel modo stanno in un archivio separato da quello di `localhost:8080`.

Menu > Importa: scegli `2026-04-24_Browser_POIpocketData.kml`.

## Pubblicazione

Per usarla dal telefono la cartella va messa su un sito **HTTPS con un nome di dominio**: il tuo server, GitHub Pages o simili.
Google non accetta indirizzi IP né HTTP semplice, tranne `localhost`; anche la posizione GPS richiede HTTPS.

Nella cartella non ci sono i tuoi POI, quindi può essere pubblica. Non aggiungerci gli export.

Su Android: apri il sito con Chrome, poi menu > Aggiungi a schermata Home > Installa.

## Collegare Google Drive (una volta sola)

Serve un ID client gratuito, creato con il tuo account su <https://console.cloud.google.com>. I nomi delle voci possono cambiare leggermente.

1. Crea un progetto, per esempio `poi-pocket-2`.
2. API e servizi > Libreria: abilita **Google Drive API**.
3. Configura la schermata di consenso OAuth: tipo **Esterno**, nome app, la tua email. Tra gli utenti di test aggiungi il tuo indirizzo Gmail.
4. Aggiungi l'ambito `https://www.googleapis.com/auth/drive.file`.
5. Crea un client OAuth di tipo **Applicazione web**. In *Origini JavaScript autorizzate* inserisci, senza barra finale:
   - `http://localhost:8080`
   - l'origine del tuo sito, per esempio `https://poi.example.it`
6. Copia l'ID client in `config.js`, così vale per tutti i dispositivi. In alternativa: Menu > Impostazioni di Google Drive.

Poi tocca **Collega Drive**. Il segreto del client non serve: non metterlo da nessuna parte.

## Come funziona la sincronizzazione

- I dati stanno sul dispositivo; su Drive c'è un solo file, `poipocket.json`. Puoi spostarlo in una cartella, non modificarlo a mano.
- L'app può vedere solo i file che ha creato lei, non il resto del Drive.
- Per ogni POI vince la modifica più recente, quindi l'orologio dei dispositivi deve essere giusto.
- Le eliminazioni si propagano. Se il file su Drive è illeggibile, la sincronizzazione si ferma senza sovrascriverlo.
- L'accesso Google dura circa un'ora. Finché è valido la sincronizzazione è automatica; poi basta toccare **Sincronizza**.
- Menu > Salva copia completa scarica tutto in JSON, reimportabile.

## Senza rete

L'app e i POI funzionano offline. Della mappa stradale restano solo le zone già guardate:
OpenStreetMap vieta di scaricare intere aree dai suoi server.

## Mappe

- **Stradale**: stile HOT, server di OpenStreetMap France.
- **Topografica**: OpenTopoMap.
- **OpenStreetMap.org**: solo da `localhost` o da un sito. Se compare "Access blocked", il browser o un'estensione per la privacy sta togliendo il Referer: usa la Stradale.
- **OpenHikingMap**: sentieri e curve di livello, da openmaps.fr (servizio gratuito sostenuto da donazioni, per uso non commerciale). Solo da un sito, e solo con la rete.

## File

| File | Contenuto |
|---|---|
| `core.js` | modello dati, fusione, coordinate, lettura e scrittura dei formati |
| `store.js` | archivio locale IndexedDB |
| `drive.js` | accesso a Google Drive |
| `app.js` | interfaccia e mappa |
| `sw.js` | funzionamento offline |
| `version.js` | numero di versione; le novità sono in `CHANGELOG.md` |
| `config.js` | ID client Google |
| `vendor/` | Leaflet 1.9.4 e Leaflet.markercluster 1.5.3, con le rispettive licenze |
