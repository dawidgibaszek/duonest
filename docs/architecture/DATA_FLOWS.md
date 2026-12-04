---
title: "Przepływy danych i kontrakty"
reviewed: 2026-12-04
source_commit: "7afd02ed1c28f1f44f38c29851aef7d402a811bc"
tags:
  - duonest
  - architecture
---

# Przepływy danych i kontrakty

## Zakończenie zadania od interfejsu do Firestore

```mermaid
sequenceDiagram
    participant UI as pages/tabs/tasks.vue
    participant Client as useTasks / FirebaseBridge
    participant API as Functions /api/duo/mutate
    participant DB as Firestore
    UI->>Client: toggleTask(id)
    Client->>API: POST {action, id, completed}
    API->>DB: transakcja z kontrolą członkostwa
    DB-->>API: zapis zadania i punktów
    API-->>Client: {task, points}
    DB-->>Client: snapshot zadania / profilu
    Client-->>UI: aktualizacja stanu
```

1. Ekran wywołuje `toggleTask`. Composable wysyła żądany stan `completed` i akcję `tasks/complete`. `FirebaseBridge.callApi` dodaje Firebase ID token, a globalna warstwa `installDuoApiFetch` obsługuje adres natywny, nagłówki wersji i App Check, jeśli jest dostępny. [Ekran](../../pages/tabs/tasks.vue), [composable](../../composables/duo/useTasks.ts), [bridge](../../composables/useFirebaseBridge.ts), [klient HTTP](../../utils/duoApiClient.ts).
2. Hosting przekierowuje API do funkcji `api`. W trybie emulatorów Nuxt stosuje swój proxy na localhost. Express sprawdza uwierzytelnienie i przekazuje UID do `mutateDuoData`. [Hosting](../../firebase.json), [Nuxt](../../nuxt.config.ts), [Express](../../functions/src/index.ts).
3. `requirePartnership` zestawia członkostwo, profil i parę w transakcji. `setTaskCompleted` sprawdza własność dokumentu i zapisuje stan zadania oraz wynik punktowy. Ponowienie tego samego stanu nie nalicza kolejnej nagrody. Cofnięcie odejmuje pierwotną nagrodę właściwej osobie, a usunięcie zachowuje przyznane punkty i oznacza zadanie przez `deleted_at`. [Członkostwo](../../functions/src/partnershipAccess.ts), [reguły domenowe](../../functions/src/duoMutations.ts), [przeliczanie punktów](../../functions/src/taskPoints.ts).
4. Composable aktualizuje lokalną listę na odpowiedź. Nasłuch przez Firestore aktualizuje stan pary i drugiego klienta. Klient może odrzucić odpowiedź, jeśli w trakcie żądania zmienił się aktywny kontekst. [Composables zadań](../../composables/duo/useTasks.ts), [synchronizacja](../../composables/duo/useRealtimeSync.ts), [obserwacje SDK](../../composables/useFirebaseBridge.ts).

## Warianty komunikacji

| Obszar | Kontrakt i właściciel |
| --- | --- |
| Zakupy | `useShopping` zapisuje bezpośrednio do `shopping_items` przez SDK. Walidują reguły Firestore. Łączenie zgodnych ilości działa po stronie klienta. |
| Kalendarz | `POST /api/calendar/subscription` wymaga konta. `GET /api/calendar/feed` obsługuje osobny sekret subskrypcji. `calendarCore.ts` prowadzi serwerową logikę feedu. |
| Parowanie | `POST /api/account/sync`, `/api/pairing/pair` i `/api/pairing/disconnect` współpracują z `duoAccount.ts`. Członkostwo jest synchronizowane między Firestore a RTDB. |
| Lokalizacja i widgety | `/api/location/{session,update,request,revoke-device}` oraz `/api/widget/{session,doodle,location,pet}` rozdzielają inicjalizację, publikację i odczyt. Weryfikuj tokeny i unieważnianie dla konkretnego endpointu. |
| Minigry | `useMinigame` łączy klienta z serwerem Colyseus przez SDK. Lobby, wyniki, zestaw komunikatów i schemat pokoju są odrębne od API Functions. |
| Powiadomienia | `/api/push/{subscribe,unsubscribe,send,test}` oraz triggery w Functions obsługują kanały powiadomień. Kontroluj treści, identyfikatory urządzeń i zgodność odbiorcy z parą. |

Pamięciówka, Sudoku i Głaskanka przyjmują tryb `solo` lub `duo` przy tworzeniu pokoju. Serwer wiąże pokój solo z UID gracza i przydziela jedno miejsce. Pokój duo jest dostępny dla aktywnej pary, ma dwa miejsca i może wysłać zaproszenie. Tryb jest stały przez całą sesję. Serwer nalicza połowę nagród solo, zaokrąglając łączną kwotę każdej waluty i szczęścia w dół. Rozliczenie zasila wspólny portfel pary. Zapisany wynik solo Pamięciówki lub Sudoku jest dostępny dla osoby, która grała. [Pokój gry](../../minigames/room.mjs), [rozliczenie](../../minigames/gameResults.mjs).

Źródła kontraktów to [rejestr tras](../../functions/src/index.ts), [zakupy](../../composables/duo/useShopping.ts), [kalendarz](../../functions/src/calendarCore.ts), [konto i parowanie](../../functions/src/duoAccount.ts), [lokalizacja](../../functions/src/duoLocation.ts), [widgety](../../functions/src/widgetAccess.ts), [powiadomienia](../../functions/src/pushCore.ts) i [serwer gier](../../minigames/server.mjs).

Natywna sesja lokalizacji powiązana z instalacją może wystawić pierwsze poświadczenie zapisu przed uzyskaniem tokenu FCM. Ręczne `resume` z `retryInitialFix: true` wymaga aktywnej zgody tej samej instalacji i ponawia brakujący lub wygasły zapis. `/api/location/update` zachowuje pole `success` i dodaje `outcome` z wynikiem `saved` lub `skipped`. Mapa potwierdza publikację na podstawie migawki Firestore. Szczegóły testów i ograniczenia dostarczania w tle zawiera [[audyt-lokalizacji-produkcja-2026-12-04]].

JSON błędów zależy od endpointu. `callApi` rozpoznaje kilka dotychczasowych kształtów i odczytuje `Retry-After` dla 429. Przy zmianie kontraktu sprawdź dokładne żądanie, wynik, limity, odpowiedzi błędu i starszych klientów natywnych. Warianty odpowiedzi szafy pet zależą już od parametrów `rendering` i `assets`. [Przetwarzanie odpowiedzi](../../composables/useFirebaseBridge.ts), [endpoint mutacji](../../functions/src/index.ts).

## Przykład analizy wpływu

Zmiana formatu punktów zadań obejmuje formularz i typy, reguły bezpośredniego tworzenia zadania, transakcyjne naliczanie i cofanie nagrody, stan punktów profilu, poziom Gniazdka i warunek odbioru kamienia milowego. Proponowana weryfikacja na dwóch kontach emulatora obejmuje ukończenie, powtórzenie tej samej operacji, cofnięcie przez partnera, zmianę listy bez przeładowania i odmowę dostępu spoza pary. Plan dotyczy hipotetycznej zmiany. [Ekran](../../pages/tabs/tasks.vue), [typy](../../types/duo.ts), [reguły](../../firestore.rules), [mutacje](../../functions/src/duoMutations.ts), [stan](../../composables/duo/state.ts).

## Przykładowy plan małej funkcji full-stack

Cel próby projektowej to wspólne przypinanie aktywnego zadania, widoczne u obojga partnerów. W sprawdzonym kodzie listy zadań i modelu nie znaleziono takiej operacji. Plan jest przykładem użycia mapy. [Ekran](../../pages/tabs/tasks.vue), [typ](../../types/duo.ts), [composable](../../composables/duo/useTasks.ts).

1. Uzgodnij kolejność listy i zachowanie zadania po ukończeniu. Rozszerz `TaskItem` o opcjonalne `pinned`, gdzie brak wartości oznacza zadanie nieprzypięte. Pozostaw obecne sortowanie wewnątrz grup.
2. Wykorzystaj istniejącą ścieżkę edycji zadania przez Firestore, jeśli przypięcie pozostaje prostą zmianą pola. Dodaj walidację typu i dopuszczalność aktualizacji w regułach. Jeśli wymaganie obejmie warunek bazujący na innych dokumentach, rozważ mutację serwerową wraz z transakcją. [Composables zadań](../../composables/duo/useTasks.ts), [reguły](../../firestore.rules), [mutacje](../../functions/src/duoMutations.ts).
3. Dodaj akcję w istniejącym menu oraz lokalne uporządkowanie listy na podstawie stanu zwracanego przez subskrypcję. Pozostaw zapytanie Firestore i jego indeks. [Ekran](../../pages/tabs/tasks.vue), [subskrypcje](../../composables/duo/useRealtimeSync.ts), [indeksy](../../firestore.indexes.json).
4. W emulatorze sprawdź wcześniejszy dokument bez pola, synchronizację w parze, odmowę dla obcego konta, ponowienie zapisu oraz ukończenie i cofnięcie ukończenia przypiętego zadania. Na uruchomionym ekranie sprawdź też fokus, etykietę akcji i aktualizację po ponownym połączeniu. [Tryb emulacji](../../scripts/dev.ts), [[DESIGN]].
