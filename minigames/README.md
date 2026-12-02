# Minigry DuoNest

Colyseus utrzymuje stan rundy i synchronizuje go przez WebSocket. Pokój solo ma jedno miejsce i jest przypisany do zalogowanego użytkownika. Pokój dla dwóch osób ma dwa miejsca i jest przypisany do aktywnego Gniazdka. Serwer weryfikuje tożsamość w Firebase Auth i sprawdza członkostwo w Firestore przez wspólną funkcję `requirePartnership`.

## Podgląd lokalny

Wymagany jest Node 22 lub nowszy oraz Firebase CLI. Z katalogu repozytorium uruchom zwykły tryb deweloperski z emulatorami.

```powershell
npm ci --prefix minigames
$env:FIREBASE_USE_EMULATORS = '1'
npm run dev
```

Dev server uruchamia Colyseus na `127.0.0.1:2567` razem z Nuxt. Jeśli ustawisz `NUXT_PUBLIC_MINIGAME_SERVER_URL`, aplikacja skorzysta ze wskazanego serwera.

Przy działających emulatorach uruchom testy w drugim terminalu.

```powershell
$env:GOOGLE_CLOUD_PROJECT = 'demo-duonest'
$env:FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099'
$env:FIRESTORE_EMULATOR_HOST = '127.0.0.1:8080'
npm test --prefix minigames
```

Test tworzy konta w projekcie demonstracyjnym i sprawdza synchronizację, autoryzację, ponowne połączenie oraz zachowanie po opuszczeniu pokoju.

Pamięciówka jest dostępna po otwarciu automatu w **Zwierzak → Salon gier**. Do podglądu kart potrzebny jest aktywny katalog garderoby wraz z grafikami w emulatorze Storage. Pokój losuje do ośmiu unikalnych strojów z całego katalogu, po jednym akcesorium na każdy dostępny slot. Gdy katalog nie zawiera aktywnych ubrań, gra losuje ubrania z plików dołączonych do aplikacji. Salon gier pokazuje drugiej osobie przycisk dołączenia do istniejącej poczekalni. Colyseus odlicza 120 sekund od chwili, gdy oba urządzenia przygotują portrety. Wyjście lub utrata połączenia w trakcie rundy kończy grę od razu.

## Dodanie gry

1. Rozszerz `MinigameRoom` według `template.mjs`. W `onCreate` wywołaj `super.onCreate(options)` i zarejestruj komunikaty gry. Waliduj dane wejściowe i aktualizuj stan na serwerze. W `start()` możesz uruchomić własną logikę rundy po wywołaniu `super.start()`.
2. Rozszerz `MinigamePlayer` lub `MinigameState` o publiczne pola synchronizowane z klientem. Własny typ gracza zwróć z `createPlayer()`. Stan prywatny przechowuj w polach pokoju.
3. Zarejestruj nową nazwę pokoju w `server.mjs` z filtrem `mode` i `matchKey`. Na ekranie gry użyj `useMinigame<NazwaStanu>('nazwa-pokoju')`. Composable obsługuje logowanie, dołączanie, synchronizację i zamykanie połączenia. Wywołaj `leave()`, gdy gracz opuszcza grę, a komponent pozostaje zamontowany.

Szablon utrzymuje rundy w pamięci. Trwałe wyniki można zapisać w Firestore po zakończeniu rundy na serwerze. Nagrody i zaproszenia można podpiąć do istniejących usług Firebase razem z konkretną grą.

## Cloud Run

Z katalogu repozytorium zbuduj obraz. Użyj istniejącego repozytorium Artifact Registry oraz konta usługi z uprawnieniami odczytu Firebase Auth (`roles/firebaseauth.viewer`) i zapisu danych Firestore. Serwer odczytuje członkostwo i garderobę oraz zapisuje energię i szczęście zwierzaka w transakcjach. Do dotychczasowej roli `roles/datastore.viewer` dodaj rolę niestandardową z `datastore.entities.create` i `datastore.entities.update` albo użyj roli `roles/datastore.user`.

```powershell
$project = 'duonest-38dc2'
$region = 'europe-west1'
$image = "$region-docker.pkg.dev/$project/NAZWA_REPO/duonest-minigames:1"
$serviceAccount = "NAZWA_KONTA@$project.iam.gserviceaccount.com"
gcloud auth configure-docker "$region-docker.pkg.dev"
docker build -f minigames/Dockerfile -t $image .
docker push $image
gcloud run deploy duonest-minigames --image $image --project $project --region $region --service-account $serviceAccount --allow-unauthenticated --port 8080 --timeout 3600 --max 1 --set-env-vars "GOOGLE_CLOUD_PROJECT=$project"
```

Cloud Run udostępnia publiczny adres HTTPS. Dostęp do pokojów nadal wymaga tokenu Firebase. Jedna instancja utrzymuje wspólny stan matchmakingu. Restart instancji kończy aktywne rundy. Przed uruchomieniem wielu instancji skonfiguruj współdzielony matchmaking Colyseus i sprawdź kierowanie połączeń do instancji, która utrzymuje dany pokój. [WebSocket w Cloud Run](https://docs.cloud.google.com/run/docs/triggering/websockets)

Buildy iOS i Androida domyślnie używają adresu HTTPS usługi `duonest-minigames` z `nuxt.config.ts`. Aby zbudować aplikację z innym serwerem, ustaw `NUXT_PUBLIC_MINIGAME_SERVER_URL` przed buildem. Firebase Hosting korzysta z osobnego buildu strony pobierania i panelu administratora.
