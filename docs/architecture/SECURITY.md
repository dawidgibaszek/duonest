---
title: "Uwierzytelnianie i autoryzacja"
reviewed: 2026-12-04
source_commit: "7afd02ed1c28f1f44f38c29851aef7d402a811bc"
tags:
  - duonest
  - architecture
---

# Uwierzytelnianie i autoryzacja

## Tożsamość i uwierzytelnianie

- Funkcja [api](../../functions/src/index.ts) pobiera `LASTFM_API_KEY` i `LASTFM_SHARED_SECRET` z Secret Managera. Przed pierwszym wdrożeniem utwórz oba sekrety i [nadaj dostęp kontu wykonawczemu API](../../scripts/provision-firebase-api-identity.ps1). Usuń wpisy o tych samych nazwach z plików `functions/.env` i `functions/.env.<project-id>`. Po zmianie wersji sekretu ponownie wdróż funkcję `api`. [Logowanie](../../functions/src/musicCore.ts) wymaga obu wartości. Ręczne podanie loginu wymaga tylko klucza API. W emulatorze użyj wartości `local` w `functions/.secret.local`, aby wyłączyć połączenie z Last.fm.

- `FirebaseBridge` obsługuje e-mail i OAuth, a na platformach natywnych integruje logowanie z Capacitor. `requireAuth` sprawdza Firebase ID token z kontrolą odwołania tokenu dla tras używających tego middleware. Wylogowanie koordynuje wyrejestrowanie części zasobów urządzenia i czyszczenie stanu. [Bridge](../../composables/useFirebaseBridge.ts), [sesja klienta](../../composables/duo/useAuthSession.ts), [Functions](../../functions/src/index.ts).
- DuoNest rejestruje sesję po zalogowaniu lub przywróceniu zapisanego logowania w obsługiwanej wersji klienta. `/api/account/sessions` sprawdza UID i potwierdzony czas logowania sesji wywołującej. Zakończenie sesji oznacza jej rekord, a klient wylogowuje się po otrzymaniu zmiany lub po ponownym sprawdzeniu dostępu. Dotyczy to klienta DuoNest. Tokeny Firebase i poświadczenia funkcji działających w tle mają osobny cykl życia. [API sesji](../../functions/src/accountSessions.ts), [klient sesji](../../composables/useAccountSessions.ts).
- App Check uwierzytelnia klienta aplikacji. Plugin klienta inicjalizuje implementację właściwą platformie, a `requireDuoClient` ma oddzielne tryby monitorowania i wymuszania. Weryfikacja minimalnej wersji zależy od zidentyfikowanej aplikacji natywnej. Faktyczne ustawienia usług produkcyjnych wymagają osobnej weryfikacji. [Plugin](../../plugins/firebase.client.ts), [middleware](../../functions/src/clientAccess.ts), [nagłówki klienta](../../utils/duoApiClient.ts).
- Administrator wymienia niedawno wystawiony ID token na sesję cookie. `createAdminRouter` sprawdza pochodzenie żądania, kontroluje ważność sesji i aktywną rolę oraz stosuje dodatkowe uprawnienia dla publikowania. [Router admin](../../functions/src/adminAccess.ts).
- Feed kalendarza, odczyt widgetu i operacje urządzeń lokalizacji mają odrębne poświadczenia o zakresie ustalonym w handlerze. Sprawdź wygasanie i odwołanie możliwości po wylogowaniu lub odłączeniu pary. [Rejestr tras](../../functions/src/index.ts), [kalendarz](../../functions/src/calendarCore.ts), [widgety](../../functions/src/widgetAccess.ts), [lokalizacja](../../functions/src/duoLocation.ts).
- Push lokalizacji zawiera identyfikator żądania i jego termin. Serwer wydaje poświadczenie pojedynczego wyniku po sprawdzeniu sekretu instalacji i członkostwa. Odczyt i zapis ponownie sprawdzają zgodę. [[ios-location-widget#Prywatność i autoryzacja]].
- Odczyt położenia w Firestore i przez API widżetu wymaga aktualnego członkostwa oraz punktu powiązanego z ważną zgodą. Po upływie zgody reguły ukrywają pozycję także przed fizycznym sprzątaniem TTL. [[audyt-lokalizacji-sesje-czasowe]].
- Udostępnianie pozycji i historii wymaga oddzielnych zgód. Funkcje sprawdzają konto, powiązanie z Gniazdkiem i zakres zgody. Nowa historia używa HTTPS, odwoływalnego sekretu instalacji i danych dostępnych wyłącznie przez API. [[lokalizacja-e2ee|Lokalizacja]].

## Granice dostępu

- Usuwanie konta wymaga sprawdzonego Firebase ID tokenu i niedawnego uwierzytelnienia. Żądanie w `account_deletions/{requestId}` zabezpiecza przed odtworzeniem profilu i ponownym sparowaniem w trakcie usuwania. Ponawialny trigger usuwa konto, gdy serwer przyjmie żądanie. Konto usługi Functions potrzebuje dostępu do usuwania użytkowników Auth, dokumentów Firestore oraz plików awatarów w Storage. [Żądanie usunięcia](../../functions/src/accountDeletion.ts), [reguły konta i parowania](../../functions/src/duoAccount.ts).
- Widoczne powiadomienia używają stałego tekstu zależnego od zdarzenia. Wrażliwe informacje są dostępne po otwarciu odpowiedniej funkcji w aplikacji. Ładunki dla urządzeń zawierają identyfikatory potrzebne do dostarczenia, nawigacji lub odświeżenia widżetu. [Teksty](../../functions/src/pushFormatter.ts), [wysyłka](../../functions/src/pushCore.ts).
- Dla klienta Firebase obowiązują reguły Firestore, RTDB i Storage. Przy zmianie zapisu sprawdź walidację pól, powiązanie z właścicielem i to, czy klient może zmienić członkostwo lub dane pochodne. [Firestore](../../firestore.rules), [RTDB](../../database.rules.json), [Storage](../../storage.rules).
- Dostęp do gestów zwierzaka w RTDB mają aktywni członkowie pary. Zapis gestu wiąże profil z zalogowanym kontem. Przejęcie przedmiotu tworzy nowy uchwyt, a reguły odrzucają zmianę pozycji po utracie własności i chronią rozpoczęte podanie jedzenia. [Reguły RTDB](../../database.rules.json).
- Katalog kategorii zakupów oraz ich kolejność są dostępne wyłącznie aktywnym członkom pary. Reguły pozwalają zmienić nazwę wyświetlaną w definicji kategorii i chronią jej stały klucz. Usunięcie dokumentu pary natychmiast blokuje odczyt i zapis. Trigger Firestore następnie usuwa subkolekcję kategorii. [Reguły](../../firestore.rules), [trigger](../../functions/src/index.ts).
- Firebase Storage zezwala na pobranie manifestu garderoby oraz plików o dozwolonych ścieżkach. Panel zapisuje zmiany przez API wymagające aktywnej roli administratora. [Reguły Storage](../../storage.rules), [router admin](../../functions/src/adminAccess.ts).
- Funkcje serwerowe korzystają z Admin SDK, więc muszą egzekwować autoryzację samodzielnie. Mutacje pary używają `requirePartnership` do walidacji konta, mapowania profilu i członkostwa. Dostęp do konkretnego dokumentu jest sprawdzany w mutacji. [Członkostwo](../../functions/src/partnershipAccess.ts), [mutacje](../../functions/src/duoMutations.ts).
- Minigry weryfikują token i dopasowują gracza do pary w `MinigameRoom.onAuth`. Sprawdź autoryzację zarówno żądań lobby i wyników, jak i dołączenia do pokoju. [Pokój](../../minigames/room.mjs), [trasy](../../minigames/server.mjs).
- Import receptur i podgląd odnośników wykonują żądania wychodzące. Zmiany w tym obszarze prześledź od limitów trasy przez parser do ograniczeń sieciowych. [Trasy](../../functions/src/index.ts), [bezpieczne pobieranie](../../functions/src/safeExternalFetch.ts), [przepisy](../../functions/src/recipeScraper.ts), [lista życzeń](../../functions/src/wishlistScraper.ts).

## Weryfikacja lokalna

Dla zmian uprawnień użyj emulatora i danych syntetycznych. Sprawdź, czy operacja jest dostępna dla właściwego profilu oraz czy odmowy są poprawne dla niezalogowanego klienta, konta spoza pary, starej sesji i konta po rozłączeniu. Uwzględnij osobno klienta SDK i trasę HTTP. Udostępniaj raport z wynikami i ścieżkami do kodu. [Lokalne testy dostępu](../../security/artex/check-local-access.mjs), [instrukcje](../../security/artex/README.md), [[KNOWN_RISKS]].
