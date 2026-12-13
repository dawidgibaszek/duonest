---
title: "Mapa systemu DuoNest"
reviewed: 2026-12-04
source_commit: "7afd02ed1c28f1f44f38c29851aef7d402a811bc"
tags:
  - duonest
  - architecture
---

# Mapa systemu DuoNest

DuoNest udostępnia parze wspólną przestrzeń do organizacji domu i relacji. Klient Nuxt działa jako SPA w przeglądarce deweloperskiej oraz w aplikacjach Capacitor. Publiczny Firebase Hosting buduje osobną stronę pobrania i obsługuje panel administracyjny oraz linki akcji konta. Adres `/downloads/DuoNest.apk` przekierowuje do najnowszego APK w Firebase Storage. [Konfiguracja Nuxt](../../nuxt.config.ts), [konfiguracja Capacitor](../../capacitor.config.ts), [Hosting](../../firebase.json), [[ANDROID_RELEASE]].

```mermaid
flowchart LR
  Person["Osoba korzystająca z DuoNest"] --> SPA["Nuxt SPA · Vue · Ionic"]
  Android["Capacitor Android · Java · widgety"] --> SPA
  IOS["Capacitor iOS · Swift · WidgetKit"] --> SPA
  Browser["Przeglądarka publiczna"] --> Hosting["Firebase Hosting · pobrania · admin"]
  SPA -->|Firebase SDK| Auth["Firebase Auth"]
  SPA -->|odczyty i zapisy według reguł| Firestore["Cloud Firestore"]
  SPA -->|obecność i sygnały| RTDB["Realtime Database"]
  SPA -->|HTTP API| Hosting
  Hosting -->|rewrite /api| API["Firebase Functions · Express"]
  API -->|Admin SDK| Firestore
  API --> RTDB
  API --> Storage["Cloud Storage"]
  API --> Notifications["FCM · Web Push · APNs"]
  SPA -->|HTTP i WebSocket| Games["Colyseus · Cloud Run"]
  Games -->|weryfikacja tokenu| Auth
  Games -->|rozliczenie gry| Firestore
```

Ścieżki do kodu diagramu są w [[MODULES]]. Sposób synchronizacji i przykładowy przebieg od ekranu do transakcji są w [[DATA_FLOWS]]. Dane, granice zaufania i interfejs opisują [[DATABASE]], [[SECURITY]] i [[DESIGN]]. [[KNOWN_RISKS]] wskazuje obszary, w których kontrola statyczna pozostawia luki.

## Od czego zacząć

- Ekran lub tekst aplikacji. Zacznij w `pages/` lub `components/`. Znajdź używany composable oraz źródło stanów i tokenów.
- Ścieżka `/api/…`. Zacznij od rejestracji funkcji w `functions/src/index.ts`, reguł przekierowania w `firebase.json` i faktycznego klienta HTTP. Jeśli problem występuje lokalnie, ustal tryb `scripts/dev.ts`.
- Problem z widocznością lub spójnością danych. Zacznij od kolekcji albo ścieżki RTDB, reguł dostępu, członkostwa i miejsca publikacji danych. Sprawdź również subskrypcje, cache i wylogowanie.
- Zachowanie widgetu albo uprawnienia systemowe. Zacznij w `plugins/native-widget.client.ts`, kodzie platformy i odpowiadającym mu endpointcie. Porównaj Android i iOS tam, gdzie współdzielą kontrakt.

## Pojęcia

| Pojęcie | Znaczenie w kodzie |
| --- | --- |
| Gniazdko / partnership | Wspólna przestrzeń pary. Dokument `partnerships/{pid}` wskazuje dwa profile. |
| UID / profile ID | UID Firebase Auth identyfikuje konto. Identyfikator profilu należy do modelu domenowego. Łączy je `members/{uid}`. |
| Bridge | `FirebaseBridge` implementuje lokalną fasadę dla Auth, Firestore, RTDB i wywołań API, z interfejsem `from(...)` do odczytu i dodawania danych. Do zmiany i usuwania pojedynczego dokumentu służą `updateById` i `deleteById`. |
| Doodle | Rysunek zapisywany jako dane trwałe. Sygnały rysowania na żywo mają odrębny kanał w RTDB. |
| Room / settlement | Pokój Colyseus prowadzi sesję gry, a rozliczenie zapisuje wynik i skutki w trwałych danych. |

Źródła terminologii są w [typach klienta](../../types/duo.ts), [walidacji członkostwa](../../functions/src/partnershipAccess.ts), [fasadzie Firebase](../../composables/useFirebaseBridge.ts), [regułach RTDB](../../database.rules.json) i [rozliczeniu minigier](../../minigames/gameResults.mjs).
