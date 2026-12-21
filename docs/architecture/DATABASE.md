---
title: "Dane, indeksy i migracje"
reviewed: 2026-12-04
source_commit: "7afd02ed1c28f1f44f38c29851aef7d402a811bc"
tags:
  - duonest
  - architecture
---

# Dane, indeksy i migracje

## Jednostki i przechowywanie

| Obszar | Ścieżki i granice |
| --- | --- |
| Tożsamość | `members/{uid}` odwzorowuje konto Auth na `profiles/{id}` i aktywną parę. W `partner_profiles/{id}` znajduje się projekcja danych partnera. `account_deletions/{requestId}` przechowuje żądanie usunięcia. Po jego zakończeniu krótki znacznik w tej kolekcji ma 24-godzinny TTL. |
| Sesje aplikacji | `account_sessions/{uid}/devices/{sessionId}` przechowuje nazwę i rodzaj urządzenia, czas otwarcia i ostatniej aktywności oraz oznaczenie zakończenia. Backend zapisuje dokumenty, a klient może obserwować dokument własnego konta powiązany z czasem logowania. [[SECURITY]]. |
| Właściciel danych | `partnerships/{pid}` posiada członków pary. Kolekcje takie jak `tasks`, `events`, `shopping_items`, `meals`, `daily_doodles`, `savings_goals` i `savings_contributions` odwołują się do pary przez `partnership_id`. |
| Plan zajęć | [calendarSources](../../functions/src/calendarSources.ts) zapisuje `calendar_sources/{uid}` z identyfikatorem pary i profilu. Pole `sources` bez indeksu mieści do trzech prywatnych adresów, ustawienia, walidatory HTTP i skompresowane wyniki. Indeks `nextAt` służy do wybierania kont do odświeżenia. Usunięcie ostatniego źródła, rozłączenie pary lub usunięcie konta usuwa dokument. |
| Filmy i seriale | [useMovies](../../composables/duo/useMovies.ts) zapisuje `movies/{id}` bezpośrednio w Firestore. Pełny dokument zawiera metadane TMDB i pola zgodności ze starszymi klientami. Po zmianie walidacji uruchom [test pełnego zapisu](../../functions/tests/moviesRules.cjs) na emulatorze. Przekroczenie limitu 1000 wyrażeń reguł powoduje odmowę nawet przy prawidłowym członkostwie i zaakceptowanym regulaminie. |
| Kategorie zakupów | `partnerships/{pid}/shopping_categories` przechowuje wybory według znormalizowanej nazwy produktu (`p_…`), definicje kategorii (`c_…`) i kolejność kategorii (`layout`). Zmiana nazwy zapisuje `display_name` w definicji, zachowując klucz używany przez produkty, zapamiętane przypisania i kolejność. Usunięcie ustawia `deleted` w definicji i przenosi produkty do „Bez kategorii” w jednej partii. Aplikacja pomija usunięte kategorie w podpowiedziach do czasu ponownego dodania. Produkty mają pole `sort_position`, a starsze wpisy bez tej wartości zachowują kolejność od najnowszego. Funkcja `clearShoppingCategoryMemory` usuwa subkolekcję po usunięciu pary. |
| Zadania | `tasks/create` i `tasks/edit` zapisują opcjonalne `deadline_at` oraz `reminder_at` jako ciągi ISO w UTC albo `null`. Dawne automatyczne `due_date` nie określa terminu użytkownika. Tylko backend zapisuje pola harmonogramu i znacznik `reminder_sent_for`. Zmiana czasu przypomnienia zeruje znacznik. [[DATA_FLOWS]] |
| Lokalizacja | `location_grants` przechowuje odwoływalną zgodę wybranej instalacji i aktywną prośbę. `partnership_locations/{pid}/location_fixes/{profileId}` przechowuje tylko ostatni odczyt i opcjonalny `battery_percent`, a `location_requests/{profileId}` stan ostatniej prośby bez współrzędnych. Zgody godzinne wygasają według pierwotnego terminu. Mapa i widżet weryfikują aktywne członkostwo. |
| Widżety lokalizacji | `widget_read_sessions` przechowuje uprawnienie odczytu i termin kolejnej próby odświeżenia. Subskrypcja wygasa po 24 godzinach bez potwierdzenia. [[ios-location-widget]]. |
| Prywatna historia lokalizacji | `location_history_v3_consents/{uid}/location_history_trips/{tripId}` zawiera pomiary, wersję, czas przyjęcia i TTL. Klient korzysta z API Functions, które sprawdza aktualny dostęp. Dokument zgody zawiera hash sekretu instalacji i zakres sesji. [[lokalizacja-e2ee|Lokalizacja]]. |
| RTDB | `members`, `community_terms`, `live/transient`, `live/presence_v2`, `live/music` i `live/pet` obsługują członkostwo, powiadomienia i stan interakcji. `mirrorTerms` w [module społeczności](../../functions/src/communityModeration.ts) zapisuje wersję zaakceptowanych zasad pod `community_terms/{uid}`. Reguły odwołują się do unieważnionych par. `live/pet/{pid}/{room}` przechowuje tylko ostatni gest każdego profilu oraz ostatni stan każdego przedmiotu w danym pokoju. |
| Storage | Publiczny odczyt obejmuje aktualne APK pod `releases/android/DuoNest.apk` oraz wybrane katalogi `pet-wardrobe/`. Do pozostałych obiektów, w tym archiwalnych APK, stosowana jest reguła domyślna. |
| Katalogi i rozliczenia | Katalogi pet, uprawnienia do zasobów i portfel są rozdzielone w modułach `petWardrobe*`, `petCare*`, `petWallet.ts` i `minigames/gameResults.mjs`. |
| Wersja portfela i zapasów | W dokumencie pary `pet_inventory_revision` rośnie w tej samej transakcji co zmiana `pet_wallet` lub `pet_food_stock` przy zakupie, karmieniu i nagrodzie z gry. Brak pola oznacza wersję 0. [Functions](../../functions/src/petFood.ts) i serwer gier ([wyniki](../../minigames/gameResults.mjs), [głaskanie](../../minigames/petting.mjs)) korzystają z tego samego licznika. |

Źródła to [reguły Firestore](../../firestore.rules), [reguły RTDB](../../database.rules.json), [Storage](../../storage.rules), [projekcja partnera](../../functions/src/partnerProfile.ts), [lokalizacja](../../functions/src/duoLocation.ts), [szafa pet](../../functions/src/petWardrobe.ts) i [wyniki gier](../../minigames/gameResults.mjs).

Firestore przechowuje metadane garderoby i ścieżki do plików. Klient pobiera z Firebase Storage manifest `pet-wardrobe/runtime/manifest.json`, wersjonowane modele Rive, podglądy, rysunki, PNG, GIF i palety. Synchronizacja publikuje pliki danej wersji przed przełączeniem manifestu. Katalog startowy ma 30 odcieni, w tym Czarną sierść. Widoczne odcienie kosztują po 30 diamentów. Biała sierść ma status beta i pozostaje ukryta w sklepie. Podglądy odcieni uwzględniają gatunek.

Administrator może utworzyć lub zmienić umaszczenie królika, kota i psa za pomocą czterech kolorów. Functions zapisuje paletę pod nową ścieżką `pet-wardrobe/items/{id}/{revision}/palette.json`, aktualizuje katalog i jego rewizję oraz usuwa zastąpioną paletę. Pola identyfikujące starsze odcienie pozostają dostępne dla zgodnych klientów. [Publikowanie pakietu](../../scripts/sync-pet-cosmetic-runtime.ts), [katalog startowy](../../scripts/sync-pet-fur-palettes.ts), [mutacje garderoby](../../functions/src/petWardrobeMutations.ts).

Obecność w `live/presence_v2` wygasa po 90 sekundach od ostatniego potwierdzenia aktywności. Klient na pierwszym planie odnawia znacznik serwera co 30 sekund dla każdej sesji. Zniknięcie ostatniej aktywnej sesji lub utrata połączenia obserwatora z RTDB od razu ukrywa status online. Nowe sesje mają klucze z prefiksem `r_`. W przypadku starszej sesji świeże `last_seen_at` z projekcji Firestore podtrzymuje status do 90 sekund od ostatniej aktywności profilu, także gdy profil był aktywny na innym urządzeniu. Android utrzymuje synchronizację danych w tle i wycofuje publikację obecności, gdy Capacitor zgłosi dezaktywację aplikacji. [Kanał RTDB](../../composables/useFirebaseBridge.ts), [stan partnera](../../composables/duo/useRealtimeSync.ts), [cykl życia](../../app.vue).

Widoczność zakładek należy do właściciela profilu. Onboarding i ustawienia zapisują `enabled_features` oraz `show_drawing_archive`. W starszych profilach bez drugiego pola archiwum pozostaje widoczne. [Zapis preferencji](../../utils/duoPersonalization.ts), [reguły profilu](../../firestore.rules).

API awatara przyjmuje wybrane formaty rastrowe i po weryfikacji zapisuje plik JPEG bez metadanych w `avatars/{uid}/`. Odczyt przez API jest dostępny dla właściciela i osoby z aktywnej pary. [Normalizacja obrazu](../../functions/src/avatarImage.ts), [zapis i odczyt](../../functions/src/profileAvatar.ts).

`firestore.indexes.json` opisuje indeksy złożone, m.in. dla `tasks` z filtrem `partnership_id` i sortowaniem `created_at`, dla `events` po `start_time` oraz dla `daily_doodles` po autorze i dniu. Przy zmianie zapytania sprawdź wszystkie jego klucze i kolejność, zakres reguł i to, czy odpowiedni indeks ma definicję. [Indeksy](../../firestore.indexes.json), [sync klienta](../../composables/duo/useRealtimeSync.ts).

## Migracje i zgodność

Repozytorium używa skryptów migracji domenowych. `migrate-firebase-access.ts` dotyczy modelu dostępu, `migrate-pairing-codes.ts` kodów parowania, a `migrate-pet-wardrobe-{ownership,storage}.ts` własności i plików szafy. Skrypty mają jawny przełącznik `--apply`. Tryb bez zapisu również może czytać dane wybranego projektu, więc potwierdź projekt i tożsamość wykonawczą przed uruchomieniem. [Migracja dostępu](../../scripts/migrate-firebase-access.ts), [parowanie](../../scripts/migrate-pairing-codes.ts), [własność](../../scripts/migrate-pet-wardrobe-ownership.ts), [Storage](../../scripts/migrate-pet-wardrobe-storage.ts).

Próbę wykonaj w emulatorze lub odrębnym projekcie testowym. Zanim zaplanujesz wdrożenie migracji, potwierdź odczyt starszych dokumentów, idempotencję, postęp po częściowym błędzie, kolejność względem reguł/indeksów oraz powrót do bezpiecznego stanu. Uwzględnij stan klienta offline i rejestrację listenerów. Dla członkostwa sprawdź również synchronizację i unieważnienie w RTDB. [Orkiestracja konta](../../functions/src/duoAccount.ts), [triggery](../../functions/src/index.ts), [emulator](../../scripts/dev.ts).
