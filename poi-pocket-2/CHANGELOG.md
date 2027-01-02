# Novità

## 1.9.1 (2 gennaio 2027)
- Nuova mappa OpenHikingMap (openmaps.fr), in fondo all'elenco delle mappe, al posto del link nella scheda.

## 1.9.0 (2 gennaio 2027)
- Rinominare un POI non aggiorna più la data di ultima modifica, come già per tag e raccolta.

## 1.8.2 (2 gennaio 2027)
- I file esportati iniziano con data e ora: 2027-01-02_0936__POI_tutti.csv. Vale anche per KML, GPX, rotta e copia JSON.

## 1.8.1 (2 gennaio 2027)
- Nella scheda tutti i campi liberi compilati, da Testo 01 a Testo 21, sono le ultime righe: nome e contenuto sulla stessa riga, con lo stesso carattere delle altre informazioni. I link lunghi sono accorciati con i puntini ma si aprono interi.

## 1.8.0 (2 gennaio 2027)
- L'ID sequenziale compare in fondo a ogni riga della lista.
- Nella scheda Testo 21 è l'ultima riga, scritto come le altre informazioni.

## 1.7.1 (1 gennaio 2027)
- Cambiare solo i tag o la raccolta di un POI non aggiorna più la data di ultima modifica, né dalla scheda, né a gruppi, né importando il CSV.

## 1.7.0 (1 gennaio 2027)
- CSV completo a 32 colonne, in lettura e scrittura: coordinate a 5 decimali, quota a 1.
- Importazione del CSV completo: aggiorna i POI per ID unico oppure sostituisce tutto l'archivio.
- ID sequenziale: mai riusato, nemmeno dopo un'eliminazione. Ricerca con #numero e ordinamento per ID.
- 21 campi liberi per ogni POI, con nomi modificabili e link cliccabili.
- Numero di versione accanto al titolo.
- Formato dei dati 4: le versioni precedenti dell'app vanno aggiornate per sincronizzare.

## 1.6.0 (1 gennaio 2027)
- Ordine dei campi uguale ovunque: Nome, Nota, Raccolta, Tag, Data creazione, Data ultima modifica, ID, Latitudine, Longitudine, Quota.
- ID visibile nella scheda e incluso in CSV, KML e GPX: in importazione riconosce un POI anche se rinominato o spostato.
- I CSV delle versioni precedenti e del vecchio POI Pocket si importano ancora.

## 1.5.0 (1 gennaio 2027)
- Data dell'ultima modifica: si aggiorna da sola, compare nella scheda e negli export.
- CSV con riga di intestazione e nuovo ordine: Nome, Nota, Raccolta, Tag, Latitudine, Longitudine, Quota, Data creazione, Data ultima modifica. I CSV precedenti si importano ancora.
- Scheda e modulo di modifica nello stesso ordine.
- Formato dei dati 3: aggiornare l'app su tutti i dispositivi.

## 1.4.0 (1 gennaio 2027)
- Data di creazione nel formato 2027-01-01_1108 nella scheda e nel CSV. KML e GPX restano in ISO 8601, come richiesto dai formati.
- Menu: recupero delle date di creazione scritte nei nomi dei POI.

## 1.3.1 (1 gennaio 2027)
- Numero di versione in fondo al Menu.
- Questo elenco delle novità.

## 1.3.0 (1 gennaio 2027)
- Raccolte: una per ogni POI, con filtro, colore e spostamento di gruppo.
- Formato dei dati 2: le versioni precedenti dell'app vanno aggiornate per sincronizzare.

## 1.2.0 (1 gennaio 2027)
- Data e ora di creazione, modificabili e incluse negli export.
- Ordinamento per data di creazione.
- ID client Google già inserito.

## 1.1.0 (29 dicembre 2026)
- Mappa stradale dai server di OpenStreetMap France: niente più "Access blocked".

## 1.0.1 (29 dicembre 2026)
- L'app funziona anche aprendo index.html con un doppio clic.
- Avvio rapido per Linux e Windows.

## 1.0.0 (29 dicembre 2026)
- Prima versione: mappa, tag, import ed export GPX, KML e CSV, sincronizzazione su Google Drive, uso offline.
