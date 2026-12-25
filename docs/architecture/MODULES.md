---
title: "Moduły, granice i punkty wejścia"
reviewed: 2026-12-04
source_commit: "7afd02ed1c28f1f44f38c29851aef7d402a811bc"
tags:
  - duonest
  - architecture
---

# Moduły, granice i punkty wejścia

## Pakiety i odpowiedzialność

| Obszar | Punkt wejścia | Granice i miejsca powiązane |
| --- | --- | --- |
| SPA | `app.vue`, `pages/index.vue`, `pages/tabs.vue`, `nuxt.config.ts` | Nuxt 4, Vue 3, Ionic Vue, Ionicons. Sekcje Organizacji i Rozrywki montują się przy pierwszym wejściu i zachowują stan widoku do opuszczenia głównej nawigacji. |
| Sesja i stan | `plugins/firebase.client.ts`, `composables/useDuoState.ts` | Firebase JS SDK, `composables/duo/state.ts`, `useAuthSession`, `useRealtimeSync`, `FirebaseBridge`. |
| Terminarz | `pages/tabs/calendar.vue`, `DuoCalendarTimeline.vue`, `DuoCalendarSyncModal.vue`, `DuoCalendarSources.vue` | Widok miesiąca lub tygodnia pokazuje oś wybranego dnia. Funkcja `dayTimeline` z `utils/calendarDates.ts` rozdziela równoczesne plany na kolumny. `useCalendarSources` łączy plany zajęć z terminarzem tylko na ekranie. Zajęcia pozostają poza `events`, punktacją, eksportem i kanałem wychodzącym. Zasady importu, subskrypcji i odświeżania opisuje [[DATA_FLOWS]]. |
| Sesje urządzeń | `components/DuoNestSettings.vue`, `composables/useAccountSessions.ts`, `functions/src/accountSessions.ts` | Rejestr sesji, aktywność i wylogowanie wybranej instancji aplikacji. |
| Auth i parowanie | `pages/login.vue`, `pages/pairing.vue`, `pages/onboarding.vue` | `composables/duo/usePairingSecurity.ts`, `functions/src/duoAccount.ts`, dokumenty członkostwa i reguły. |
| Zadania i przypomnienia | `pages/tabs/tasks.vue`, `components/DuoNestSettings.vue` | `composables/duo/useTasks.ts` wysyła mutacje do `functions/src/duoMutations.ts`. Harmonogram `deliverTaskReminders` korzysta z `functions/src/taskReminders.ts` i `pushCore.ts`. |
| Dane współdzielone | `pages/tabs/*`, `composables/duo/*` | Bezpośrednie operacje SDK pod Firebase Rules lub mutacje HTTP w `duoMutations.ts`; dla zadań, oszczędności i pet sprawdź transakcje. |
| Zakupy | `pages/tabs/shopping.vue`, `composables/duo/useShopping.ts` | Wspólne kategorie i kolejność są synchronizowane przez Firestore, także dla zmian zakolejkowanych bez sieci. `clearShoppingCategoryMemory` sprząta dane po rozłączeniu pary. |
| Firebase Functions | `functions/src/index.ts` | Express, Firebase Admin, funkcje HTTP, triggery Auth/Firestore, harmonogram widżetów lokalizacji i powiadomienia. Logika domenowa w plikach obok. |
| Publiczny Hosting | `hosting/public/index.html`, `hosting/nuxt.config.ts`, `hosting/pages/`, `firebase.json` | Strona pobrania to statyczny HTML i CSS bez skryptów. Nuxt buduje osobno panel administracyjny, politykę prywatności, regulamin i pomoc. Skrypt `scripts/stage-hosting-assets.mjs` sprawdza listę stron i dodaje zasoby. Hosting kieruje API i obsługę linków akcji do Functions. |
| Panel administracyjny | `pages/admin.vue`, `functions/src/adminAccess.ts` | Router admin ma sesję i role niezależne od przebiegu zwykłej sesji aplikacji. |
| Minigry | `minigames/server.mjs`, `minigames/room.mjs`, `composables/useMinigame.ts` | Osobny serwer Colyseus i transport WebSocket. `MinigameRoom` zarządza rejestrem pokoi każdej gry, a `useMinigame` po stronie klienta obsługuje wybór trybu i dołączanie do pokoju. Serwer udostępnia odczyt lobby Duo dla Pamięciówki, Sudoku i Głaskanki oraz rekordy Głaskanki według wersji zasad. Pokój uwierzytelnia gracza i rozlicza wynik w Firebase. |
| Android | `android/app/src/main/java/com/belka/duonest/MainActivity.java` | Capacitor, Java, natywne pluginy, WorkManager, FCM, widżety i instrumentacyjne testy widgetów. |
| iOS | `ios/App/App/SceneDelegate.swift`, `ios/App/DuoNestWidget/DuoNestWidget.swift` | Capacitor, Swift, SwiftPM, WidgetKit oraz rozszerzenie `DuoLocationPush`. |
| Historia lokalizacji | `DuoLocation` w Capacitor, `components/DuoLocationHistory.vue`, `functions/src/locationHistory.ts` | Rejestratory natywne wysyłają zapisane podróże przez HTTPS. `shared/locationTrip.ts` przygotowuje statystyki i geometrię mapy. [[lokalizacja-e2ee|Lokalizacja]]. |

Repozytorium ma trzy oddzielne manifesty npm i lockfile zamiast wspólnego workspace npm. Wersję Node projektu wskazują `.nvmrc` i `.node-version` (22), Functions deklarują 22, a minigry co najmniej 22. Dokładne wersje rozwiązuje właściwy lockfile. [SPA](../../package.json), [Functions](../../functions/package.json), [minigry](../../minigames/package.json), [Node](../../.node-version).

## Zależności i cykl życia

- `useDuoState` składa composables domenowe nad modułowymi `ref` i `computed`. `useAuthSession` przywraca sesję i koordynuje wylogowanie. `useRealtimeSync` łączy obserwację członkostwa i danych pary, subskrypcje i dane z pamięci lokalnej. Sprawdź zachowanie po ponownym połączeniu, zmianie pary i zmianie konta. [Stan](../../composables/duo/state.ts), [składanie stanu](../../composables/useDuoState.ts), [sesja](../../composables/duo/useAuthSession.ts), [synchronizacja](../../composables/duo/useRealtimeSync.ts).
- Typy klienta są w `types/duo.ts`. Klient i serwer sprawdzają punkty historii lokalizacji w `functions/src/locationPoint.ts`. Przy odczycie starszej historii klient dopuszcza niższą dokładność pomiaru niż przy zapisie nowych punktów. Granice Firestore i HTTP weryfikują również reguły i kod serwera. Korzeń nie jest jedynym konsumentem kodu współdzielonego — sprawdź importy między `utils/`, `functions/src/` oraz `minigames/`, w szczególności typy domenowe, zasoby pet i rozliczenia gier. [Typy](../../types/duo.ts), [reguły](../../firestore.rules), [minigry](../../minigames/gameResults.mjs).
- Funkcje domenowe oddzielają interfejs HTTP od uprawnień, operacji na danych i integracji, ale rejestracja tras i triggerów pozostaje skupiona w `index.ts`. Przy zmianie handlera prześledź także inne wywołania tego samego modułu. [Wejście Functions](../../functions/src/index.ts), [mutacje](../../functions/src/duoMutations.ts), [członkostwo](../../functions/src/partnershipAccess.ts).

## Budowanie i środowiska

- [Konfiguracja Nuxta](../../nuxt.config.ts) wyklucza z projektu TypeScript katalogi platform natywnych oraz wyniki kompilacji Hostingu i Functions. Kopie pakietów JavaScript mogą przekroczyć limit serwera TypeScript i wyłączyć rozpoznawanie autoimportów Vue. Po zmianie wykluczeń odśwież deklaracje poleceniem `node node_modules/nuxt/bin/nuxt.mjs prepare`.

- Nuxt generuje pakiet SPA, a Capacitor pobiera go z `dist`. `npm run build` tworzy również lokalny wynik Nitro. Publiczny Hosting bierze `dist-hosting` i buduje przez `generate:hosting`. `functions/lib` powstaje przez TypeScript i kopiowanie szablonów e-mail. [Skrypty SPA](../../package.json), [Capacitor](../../capacitor.config.ts), [Hosting](../../firebase.json), [Functions](../../functions/package.json).
- Tryb deweloperski z `FIREBASE_USE_EMULATORS=1` uruchamia lokalny projekt demonstracyjny i przekierowuje API do emulatora. Osobny serwer gier jest częścią lokalnego workflow, gdy jego zależności są zainstalowane. [Bootstrap](../../scripts/dev.ts), [konfiguracja](../../nuxt.config.ts), [instrukcja minigier](../../minigames/README.md).
- W trybie deweloperskim Nuxt współdzieli z Vite obserwację plików (`experimental.watcher: 'builder'`). Zmiany w szablonach Vue i CSS trafiają do otwartej strony przez HMR. Wykluczenia katalogów natywnych i wyników kompilacji są w [konfiguracji Nuxt](../../nuxt.config.ts).
- W repozytorium istnieje skrypt Xcode Cloud po klonowaniu. W sprawdzonym commicie nie ma śledzonego workflow GitHub Actions. Produkcyjne ustawienia usług poza repozytorium pozostają poza zakresem weryfikacji. [Skrypt iOS](../../ios/App/ci_scripts/ci_post_clone.sh), [manifest wdrożeń](../../firebase.json), [kontener minigier](../../minigames/Dockerfile).
