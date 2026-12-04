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
| Tożsamość | `members/{uid}` odwzorowuje konto Auth na `profiles/{id}` i aktywną parę. W `partner_profiles/{id}` znajduje się projekcja danych partnera. |
| Właściciel danych | `partnerships/{pid}` posiada członków pary. Kolekcje takie jak `tasks`, `events`, `shopping_items`, `meals`, `daily_doodles`, `savings_goals` i `savings_contributions` odwołują się do pary przez `partnership_id`. |
| Lokalizacja | `partnership_locations/{pid}` i `location_fixes/{profileId}` są osobną powierzchnią dostępu. Sprawdź grant urządzenia, stan udostępniania i widok widgetu. |
| RTDB | `members`, `live/transient`, `live/presence_v2` i `live/music` obsługują dane członkostwa i bieżące powiadomienia. Reguły odwołują się do unieważnionych par, a dozwolone zdarzenia przejściowe mają konkretny zbiór akcji. |
| Storage | `releases/android/` oraz wybrane katalogi `pet-wardrobe/` mają jawne reguły odczytu. Do pozostałych obiektów stosowana jest reguła domyślna. |
| Katalogi i rozliczenia | Katalogi pet, uprawnienia do zasobów i portfel są rozdzielone w modułach `petWardrobe*`, `petCare*`, `petWallet.ts` i `minigames/gameResults.mjs`. |

Źródła to [reguły Firestore](../../firestore.rules), [reguły RTDB](../../database.rules.json), [Storage](../../storage.rules), [projekcja partnera](../../functions/src/partnerProfile.ts), [lokalizacja](../../functions/src/duoLocation.ts), [szafa pet](../../functions/src/petWardrobe.ts) i [wyniki gier](../../minigames/gameResults.mjs).

Widoczność zakładek należy do właściciela profilu. Onboarding i ustawienia zapisują `enabled_features` oraz `show_drawing_archive`. W starszych profilach bez drugiego pola archiwum pozostaje widoczne. [Zapis preferencji](../../utils/duoPersonalization.ts), [reguły profilu](../../firestore.rules).

API awatara przyjmuje wybrane formaty rastrowe i po weryfikacji zapisuje plik JPEG bez metadanych w `avatars/{uid}/`. Odczyt przez API jest dostępny dla właściciela i osoby z aktywnej pary. [Normalizacja obrazu](../../functions/src/avatarImage.ts), [zapis i odczyt](../../functions/src/profileAvatar.ts).

`firestore.indexes.json` opisuje indeksy złożone, m.in. dla `tasks` z filtrem `partnership_id` i sortowaniem `created_at`, dla `events` po `start_time` oraz dla `daily_doodles` po autorze i dniu. Przy zmianie zapytania sprawdź wszystkie jego klucze i kolejność, zakres reguł i to, czy odpowiedni indeks ma definicję. [Indeksy](../../firestore.indexes.json), [sync klienta](../../composables/duo/useRealtimeSync.ts).

## Migracje i zgodność

Repozytorium używa skryptów migracji domenowych. `migrate-firebase-access.ts` dotyczy modelu dostępu, `migrate-pairing-codes.ts` kodów parowania, a `migrate-pet-wardrobe-{ownership,storage}.ts` własności i plików szafy. Skrypty mają jawny przełącznik `--apply`. Tryb bez zapisu również może czytać dane wybranego projektu, więc potwierdź projekt i tożsamość wykonawczą przed uruchomieniem. [Migracja dostępu](../../scripts/migrate-firebase-access.ts), [parowanie](../../scripts/migrate-pairing-codes.ts), [własność](../../scripts/migrate-pet-wardrobe-ownership.ts), [Storage](../../scripts/migrate-pet-wardrobe-storage.ts).

Próbę wykonaj w emulatorze lub odrębnym projekcie testowym. Zanim zaplanujesz wdrożenie migracji, potwierdź odczyt starszych dokumentów, idempotencję, postęp po częściowym błędzie, kolejność względem reguł/indeksów oraz powrót do bezpiecznego stanu. Uwzględnij stan klienta offline i rejestrację listenerów. Dla członkostwa sprawdź również synchronizację i unieważnienie w RTDB. [Orkiestracja konta](../../functions/src/duoAccount.ts), [triggery](../../functions/src/index.ts), [emulator](../../scripts/dev.ts).
