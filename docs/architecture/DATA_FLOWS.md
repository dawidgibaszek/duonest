---
title: "Przepływy danych i kontrakty"
reviewed: 2026-12-04
source_commit: "7afd02ed1c28f1f44f38c29851aef7d402a811bc"
tags:
  - duonest
  - architecture
---

# Przepływy danych i kontrakty

## Odświeżanie wspólnych danych

Po potwierdzeniu sesji i członkostwa [klient](../../composables/duo/useAuthSession.ts) równolegle pobiera profil i dane pary. Udostępnia je po sprawdzeniu zgodności konta i Gniazdka. [Synchronizacja pary](../../composables/duo/useRealtimeSync.ts) uruchamia nasłuchy na podstawie tego potwierdzenia. Po wznowieniu połączenia ponownie sprawdza członkostwo.

Pierwsze dane listy pochodzą z nasłuchu Firestore. Do tego czasu [widok wczytywania](../../components/DuoListLoading.vue) zastępuje komunikat o pustej liście i po pięciu sekundach pozwala ponowić odczyt. Ręczne odświeżenie zakładki pobiera tylko jej dane. Gniazdko i powrót po utracie sieci odświeżają wszystkie listy równolegle. Każda lista trafia do widoku i pamięci lokalnej po zakończeniu własnego odczytu. Wyjątkiem są wpłaty, które wymagają listy aktywnych celów oszczędnościowych. [Klient](../../utils/partnershipSync.ts) pomija wynik odczytu, jeśli w trakcie zmieniło się konto lub Gniazdko albo nowszy zapis lub nasłuch zastąpił listę.

[Podgląd zmiany](../../utils/listPreview.ts) łączy oczekującą edycję filmu, posiłku, planu lub marzenia z najnowszym odczytem. Do czasu potwierdzenia blokuje drugi zapis tego samego wiersza i pozostaje poza pamięcią trwałą. Po błędzie znika, odsłaniając ostatnie potwierdzone dane, w tym równoczesne zmiany drugiej osoby. Zmiana konta lub pary czyści podglądy. [Wskaźnik zapisu](../../utils/writeFeedback.ts) pojawia się po 400 ms i znika po zakończeniu ostatniego śledzonego zapisu. Punkty, stan skarbonek i zakupy zwierzaka wymagają potwierdzenia serwera.

## Usuwanie konta

Edycja profilu i ekrany konfiguracji konta otwierają ten sam formularz potwierdzenia. Firebase ponownie uwierzytelnia wybrane konto. Dla konta powiązanego z Apple klient odwołuje poświadczenie Apple przed wysłaniem `POST /api/account/delete`. Functions zapisuje żądanie przed rozpoczęciem usuwania. Usunięcie konta usuwa również wspólne Gniazdko i jego dane. Drugie konto oraz jego prywatna historia pozostają dostępne. Klient kończy sesję po potwierdzeniu ukończenia lub przyjęcia żądania przez serwer. [Formularz](../../components/DuoAccountDeletion.vue), [bridge](../../composables/useFirebaseBridge.ts), [handler](../../functions/src/accountDeletion.ts).

## Analityka i diagnostyka aplikacji mobilnej

Obie zgody są domyślnie wyłączone i zapisywane osobno. Analityka przesyła zdarzenia oraz stałe nazwy ekranów po włączeniu zgody. Standardowy onboarding prosi o zgodę po utworzeniu konta i sparowaniu, więc lejek obejmuje osoby, które miały zgodę już w chwili zdarzenia. [Zgoda i zdarzenia](../../composables/useDuoAnalytics.ts), [nazwy ekranów](../../plugins/usage-analytics.client.ts), [lejek](../../functions/src/adminAnalytics.ts).

Diagnostyka zapisuje na urządzeniu techniczne pomiary i liczniki. Lokalna zgoda i kolejka raportów są wyłączone z kopii zapasowych. Klient wysyła partie do `POST /api/diagnostics/:platform` podczas aktywnej sesji i potwierdza je po odpowiedzi serwera. Cofnięcie zgody wstrzymuje wysyłkę kolejnych partii i usuwa lokalną kolejkę. Serwer sprawdza sesję, zapisuje dozwolone pola pod losowym identyfikatorem raportu i ustawia wygaśnięcie po 30 dniach. [Wysyłka](../../composables/useDuoDiagnostics.ts), [trasa](../../functions/src/index.ts), [zapis](../../functions/src/nativeDiagnostics.ts).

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

Zadanie cykliczne czeka na kolejne wystąpienie wyliczone z `completed_at` i interwału. Widok zadań odlicza pozostały czas w sekcji „Czekają na powtórzenie”, gdy ekran jest widoczny. Po upływie terminu zadanie wraca do sekcji „Do zrobienia”. Serwer sprawdza termin i poprzednie `completed_at` w transakcji, zanim przyzna kolejne punkty. Edycja używa `tasks/edit` z istniejącą autoryzacją pary. Zapisany stan wykonania i przyznane punkty są zachowane po zmianie ustawień lub wyłączeniu cyklu. [Terminy powtórzeń](../../functions/src/taskSchedule.ts).

Tworzenie i edycja zadania przez `/api/duo/mutate` wymagają przyszłych dat, jeśli je wybrano. Termin bez godziny oznacza koniec lokalnego dnia. Przypomnienie jest jednorazowe i może wypadać najpóźniej w terminie wykonania. Co minutę [obsługa przypomnień](../../functions/src/taskReminders.ts) sprawdza ostatnią godzinę, pomija usunięte i wykonane zadania oraz weryfikuje członkostwo. Przed wysyłką zapisuje znacznik w transakcji, aby uniknąć powtórzeń. Push trafia do przypisanej osoby albo obu osób przy wspólnym zadaniu. Urządzenie musi mieć zgodę na powiadomienia i włączoną kategorię `taskReminders`, która początkowo dziedziczy ustawienie `tasks`.

## Odbiór nagrody

`milestones/complete` obciąża saldo i oznacza cel jako ukończony w jednej transakcji. Koszt osobistego celu pokrywa przypisana osoba. Wspólny cel wykorzystuje najpierw dostępne punkty osoby odbierającej nagrodę, a potem punkty drugiej osoby. Powtórzenie żądania dla ukończonego celu jest bezskuteczne. Akcja „Ustaw ponownie” otwiera cel do kolejnego odbioru i zachowuje poprzednie obciążenie. Odpowiedź zawiera cel oraz sumy wydanych punktów (`spent`), dzięki czemu [klient](../../composables/duo/useMilestones.ts) aktualizuje saldo wraz z celem.

Saldo do wydania to zdobyte punkty profilu pomniejszone o jego wpis w `partnerships/{pid}.reward_points_spent`, z dolną granicą zera. Brak wpisu oznacza zero wydanych punktów. Poziom i jego postęp używają wyłącznie zdobytych punktów. Zmiana wydatków dociera do obojga partnerów istniejącym nasłuchem Gniazdka. Reguły Firestore pozwalają modyfikować wydatki wyłącznie z serwera. [Transakcja](../../functions/src/duoMutations.ts), [saldo](../../functions/src/rewardPoints.ts), [widok](../../pages/tabs/nest.vue), [reguły](../../firestore.rules).

## Warianty komunikacji

Po utworzeniu konta `provisionDuoProfile` w [Firebase Functions](../../functions/src/index.ts) ponownie pobiera użytkownika przez [findAuthUser](../../functions/src/authUser.ts). Gdy konto już nie istnieje, kończy pracę. Inne błędy Firebase Auth trafiają do mechanizmu ponowień.

Przy starcie [odtwarzanie sesji](../../composables/duo/useAuthSession.ts) potwierdza sesję urządzenia, członkostwo i profil. Dla pary pobiera też Gniazdko i profil drugiej osoby. Poszczególne odczyty mają limit czasu. Po błędzie klient ponawia próbę z rosnącym odstępem. Gdy dostęp jest potwierdzony i zakończono konfigurację, [app.vue](../../app.vue) uruchamia [nasłuch list](../../composables/duo/useRealtimeSync.ts). Pobranie list nie opóźnia już opuszczenia ekranu startowego.

| Obszar | Kontrakt i właściciel |
| --- | --- |
| Zakupy | `useShopping` kolejkuje zmiany produktów, kategorii i ich kolejności na urządzeniu przed aktualizacją widoku. `useShoppingOutbox` przesyła je przez SDK, gdy wróci sieć i aplikacja potwierdzi kontekst konta oraz pary. Zmiana nazwy kategorii aktualizuje jeden dokument, a nagłówki, filtry i edycja produktu korzystają z tej samej nazwy. Przeniesienie produktu do innej kategorii albo zmiana w edycji zapisuje produkt i jego przypisanie w jednej partii Firestore. Szybkie dodawanie używa zapamiętanej kategorii tej samej nazwy lub danych z istniejących zakupów pary. Przy braku dopasowania wybiera kategorię domyślną „Bez kategorii”. |
| Kalendarz | `POST /api/calendar/subscription` wymaga konta. `GET` i `HEAD` na `/api/calendar/feed` weryfikują sekret linku i bieżące członkostwo. [Kanał subskrypcji](../../functions/src/calendarCore.ts) i eksport pliku korzystają ze [wspólnego zapisu iCalendar](../../functions/src/calendarExport.ts). |
| Plan zajęć | [useCalendarSources](../../composables/useCalendarSources.ts) wywołuje `POST /api/calendar/sources` z `partnershipId` i akcją `open`, `list`, `connect`, `change`, `refresh` lub `disconnect`. Odpowiedź zawiera ustawienia własnych źródeł i dozwolone terminy. [Parser](../../functions/src/calendarIcs.ts) rozwija do 600 terminów na źródło w oknie od 7 dni wstecz do 120 dni naprzód. Daty całodniowe zachowują lokalne granice z wyłącznym końcem. |
| Last.fm | Onboarding i edycja profilu korzystają z [useMusic](../../composables/useMusic.ts). `GET /api/lastfm/start` zwraca adres logowania. Po powrocie aplikacja sprawdza stan logowania i konto, a następnie wysyła token do `POST /api/lastfm/callback`. Ręczne podanie loginu korzysta z `POST /api/lastfm/connect`. Samo HTTP 200 z `/status` nie potwierdza konfiguracji Last.fm. [Obsługa powrotu](../../pages/auth/lastfm/callback.vue), [API](../../functions/src/musicCore.ts), [[SECURITY]]. |
| Parowanie | `POST /api/account/sync`, `/api/pairing/pair` i `/api/pairing/disconnect` współpracują z `duoAccount.ts`. Transakcja parowania zmienia oba kody. Po utracie odpowiedzi [klient](../../composables/duo/usePairingSecurity.ts) sprawdza własny profil, Gniazdko i profil drugiej osoby na serwerze. Ponawia odczyt po powrocie sieci i na pierwszym planie. Kolejne wysłanie kodu wymaga działania użytkownika. Członkostwo jest synchronizowane między Firestore a RTDB. |
| Sesje urządzeń | Klient potwierdza sesję przez `POST /api/account/sessions` przed synchronizacją profilu i odświeża aktywność na pierwszym planie. Modal ustawień pobiera listę i kończy wybraną sesję. Klient docelowy obserwuje swój dokument w Firestore i wykonuje wylogowanie po wykryciu zakończenia. |
| Lokalizacja i widgety | `/api/location/{session,request,claim,update,revoke-device}` obsługuje zgodę i pojedynczy pomiar. `/api/widget/location?refresh=1` odnawia subskrypcję. `POST /api/widget/location/subscription` wyłącza próby po usunięciu widżetu. `DELETE /api/widget/session` odwołuje poświadczenie instalacji po wylogowaniu. |
| Historia lokalizacji | `POST /api/location/history` obsługuje zgodę, odczyt i usuwanie podróży. Natywne `/api/location/history/{upload,revoke}` korzystają z odwoływalnego sekretu. Klient oblicza statystyki i geometrię na otrzymanych pomiarach. [[lokalizacja-e2ee|Lokalizacja]]. |
| Minigry | `useMinigame` łączy klienta z serwerem Colyseus przez SDK. Lobby, wyniki, zestaw komunikatów i schemat pokoju są odrębne od API Functions. |
| Powiadomienia | `/api/push/{subscribe,unsubscribe,send,test}` oraz triggery w Functions obsługują kanały powiadomień. Kontroluj treści, identyfikatory urządzeń i zgodność odbiorcy z parą. |

`refreshCalendarSources` poza emulatorem co 10 minut wybiera do 80 kont. Pobranie w tle przypada po 3 godzinach. Widoczny Terminarz sprawdza stan przy otwarciu i co około 2 minuty. Dla własnych źródeł wywołuje `open`, które może pobrać zmiany po godzinie od ostatniego sukcesu, również na emulatorze. Użytkownik może ręcznie odświeżyć źródło raz na minutę. Błąd zachowuje ostatni wynik i wyznacza ponowienie po 15 minutach. Odpowiedź HTTP 304 pozwala użyć poprzednich terminów przez maksymalnie dobę od przeliczenia. Zapis wyniku wymaga aktualnego członkostwa i zgodnej blokady pobrania.

Zewnętrzna aplikacja sama ustala częstotliwość odczytu wspólnych planów DuoNest. Kanał zachowuje UID przy edycji i podaje czas ostatniej zmiany dokumentu. Plany bez poprawnej godziny końca mają w eksporcie godzinę długości. Link z emulatora można sprawdzić lokalnie. Jego token działa tylko w lokalnym projekcie.

[Import pliku](../../utils/calendarImport.ts) tworzy jednorazowe kopie w `events`. Korzysta z [parsera planów](../../functions/src/calendarReader.ts), zachowuje pojedyncze daty poza oknem i rozwija serie w zakresie od 7 dni wstecz do 120 dni naprzód. Limit wynosi 600 terminów i 2 MiB. Całe dni zapisuje jako przedziały pomiędzy lokalnymi północami. Przy ponownym imporcie klient porównuje tytuł, czas rozpoczęcia z dokładnością do sekundy i miejsce. Po błędzie pozostawia w podglądzie niezapisane plany.

Pamięciówka, Sudoku i Głaskanka przyjmują tryb `solo` lub `duo` przy tworzeniu pokoju. Serwer wiąże pokój solo z UID gracza i przydziela jedno miejsce. Pokój duo jest dostępny dla aktywnej pary, ma dwa miejsca i może wysłać zaproszenie. Tryb jest stały przez całą sesję. Po ukończeniu rundy w każdej z trzech gier serwer losuje od 20 do 40 punktów procentowych szczęścia dla wspólnego zwierzaka. W Solo i Duo obowiązuje ten sam zakres i limit 100% szczęścia. W Solo serwer dzieli przez dwa liczbę monet i diamentów z Pamięciówki i Sudoku, zaokrąglając w dół. Głaskanka ma osobny rozkład nagród. Rozliczenie zasila wspólny portfel pary. Zapisany wynik solo Pamięciówki lub Sudoku jest dostępny dla osoby, która grała. [Pokój gry](../../minigames/room.mjs), [rozliczenie](../../minigames/gameResults.mjs).

W otwartym Salonie gier zmiana lub usunięcie dokumentu `minigame_invites/{game}` od razu zleca ponowne sprawdzenie poczekalni tej gry. Modal pobiera dostępność z Colyseus także okresowo. Przycisk dołączenia korzysta z identyfikatora potwierdzonej poczekalni. [Nasłuch zaproszeń](../../composables/duo/useRealtimeSync.ts), [Salon gier](../../components/DuoPetTab.vue).

Po wyjściu jednej osoby przed startem rundy klient usuwa zaproszenie do zamkniętej poczekalni z bieżącego widoku. Druga osoba może wybrać Solo lub otworzyć nową poczekalnię Duo w tym samym oknie. Wycofanie dokumentu zaproszenia usuwa przypisany mu komunikat o oczekiwaniu. [Obsługa połączenia](../../composables/useMinigame.ts), [nasłuch zaproszeń](../../composables/duo/useRealtimeSync.ts), [komunikat o zamknięciu](../../components/DuoMinigameLobbyClosed.vue).

W Sudoku Duo klient zgłasza `sudokuBonuses: true` przy dołączaniu. W poczekalni każda osoba może wysłać komunikat `color` z nazwą wolnego koloru z palety. Serwer wiąże kolor z sesją w `playerColors`. Wybór pozostaje w pokoju po zmianie trudności i ponownym połączeniu. Jeśli obie aplikacje obsługują premie, przy starcie serwer losuje po trzy puste pola w każdym z dwóch kolorów i udostępnia je w `bonusCells` pod indeksami planszy.

Obie osoby mogą uzupełnić dowolne puste pole. Pierwszy poprawny wpis na polu w kolorze osoby wykonującej ruch dodaje jedną monetę do wspólnego portfela. Serwer dolicza ją do nagród za kwadraty i zapisuje łączną kwotę w dotychczasowym rozliczeniu rundy. Klient oblicza wyróżnienia i dostępność cyfr na klawiaturze na podstawie potwierdzonych wartości `cells`. [Klient Sudoku](../../components/DuoPetSudoku.vue), [pokój Sudoku](../../minigames/sudoku.mjs), [reguły](../../minigames/sudokuRules.ts).

W Głaskance runda zaczyna się od 10 sekund w obu trybach. Serwer losuje rodzaj, pole i czas pojawienia się każdego obiektu. Każde poprawne pogłaskanie skraca czas wyświetlania zwierzaków i przeszkód oraz odstęp między kolejnymi celami. Po 30 trafieniach mnożnik tempa rośnie liniowo o 0,1 na każde 10 trafień, bez górnego limitu. Powyżej ×2 skracają się też animacje celów i czas oczekiwania na ponowne użycie dołka. Klient zgłasza `pettingRulesVersion` przy dołączaniu, a pokój wybiera zasady obsługiwane przez wszystkich graczy. W wersji 2 poprawne pogłaskanie daje punkt i sekundę w obu trybach. W pokojach z nagrodami na planszy można zgromadzić do 20 sekund zapasu. Kupa odejmuje trzy sekundy. Każdy zwierzak, który schowa się bez pogłaskania, odejmuje sekundę. W Duo gospodarz głaszcze miętowe zwierzaki, a druga osoba fioletowe. Trafienie w drugi kolor chowa zwierzaka i odejmuje sekundę ze wspólnej puli. [Klient gry](../../components/DuoPetPetting.vue), [pokój Głaskanki](../../minigames/petting.mjs), [reguły](../../minigames/pettingRules.ts).

Gdy wszyscy gracze zgłoszą `pettingPickups`, pokój ustawia `pickups` i losuje kolejne nagrody przez całą rundę bez limitu sztuk. Pierwsza moneta pojawia się po 1,8–2,4 s aktywnej gry. Od pojawienia się nagrody do następnej upływa 4–6 s w Solo lub 3–4,5 s w Duo. Pierwszy diament to trzecia lub czwarta nagroda w Solo albo druga lub trzecia w Duo. Później diament pojawia się co 4–6 nagród. Nagroda pozostaje przez 1,4 s. Pierwsze prawidłowe `petting-hit` z identyfikatorem aktywnej nagrody usuwa cel i zwiększa `coinsEarned` albo `diamondsEarned` o jeden. Pominięcie nagrody nie ma kary. W pokojach ze starszym klientem nie pojawiają się waluty. Pogłaskania w żadnym trybie nie dają walut. Po zakończeniu rundy, również przy wyjściu, serwer zapisuje zebrane sztuki w portfelu w transakcji z potwierdzeniem `petting-<roomId>`. [Harmonogram](../../minigames/pettingRules.ts), [rozliczenie Głaskanki](../../minigames/petting.mjs).

Jeśli wszyscy gracze zgłoszą obsługę `pettingInteractiveHiding`, serwer oznacza samoczynnie chowającego się zwierzaka jako `hiding`. Chowanie trwa 200 ms do tempa ×2, a powyżej tego progu czas maleje proporcjonalnie do odwrotności mnożnika. W tym czasie serwer nadal przyjmuje trafienia, a karę za przeoczenie nalicza dopiero przy usunięciu celu po tym czasie. W pokojach ze starszym klientem serwer usuwa cel na początku animacji. [Dołączanie do gry](../../composables/useMinigame.ts), [pokój Głaskanki](../../minigames/petting.mjs).

Klient renderuje przed rundą dwie wersje głowy zwierzaka w Duo. Obie korzystają z gatunku i dodatków wspólnego zwierzaka. Kolor gracza zastępuje futro i pozostaje widoczny podczas głaskania. [Klient gry](../../components/DuoPetPetting.vue), [przycięcie portretu](../../utils/petPettingHead.ts).

Rekordy Solo liczone według pogłaskań są zapisywane jako `strokeScores` obok wcześniejszych `scores` liczonych w sekundach. Salon gier pobiera nową punktację z `GET /petting/scores/:matchKey?rulesVersion=2`. Wersja bez parametru zwraca dotychczasowe rekordy. [Serwer gier](../../minigames/server.mjs), [zapisy rekordów](../../minigames/petting.mjs).

Źródła kontraktów to [rejestr tras](../../functions/src/index.ts), [zakupy](../../composables/duo/useShopping.ts), [kalendarz](../../functions/src/calendarCore.ts), [konto i parowanie](../../functions/src/duoAccount.ts), [lokalizacja](../../functions/src/duoLocation.ts), [widgety](../../functions/src/widgetAccess.ts), [powiadomienia](../../functions/src/pushCore.ts) i [serwer gier](../../minigames/server.mjs).

Zgoda lokalizacji jest niezależna w obu kierunkach i przypisana do wybranej instalacji. Onboarding, mapa i ustawienia uruchamiają udostępnianie bez limitu godziny na iOS i Androidzie z obsługą odczytów w tle. Przeglądarka korzysta z odczytów udostępnionych przez aplikację mobilną. Serwer łączy żądania z mapy i widżetów. Przy autoryzacji żądania urządzenie wymienia sekret instalacji na ważne przez krótki czas poświadczenie wyniku. Mapa odbiera pomiar i stan przez Firestore, a widżet przez autoryzowany endpoint. Harmonogram Firebase wykonuje próby dla aktywnych subskrypcji. [[ios-location-widget]].

[Mostek widżetów](../../plugins/native-widget.client.ts) sprawdza dostęp po powrocie aplikacji na pierwszy plan i odzyskaniu sieci. Po błędzie rejestracji ponawia próbę w aktywnej aplikacji z rosnącym odstępem od 5 sekund do 5 minut. [Android](../../android/app/src/main/java/com/belka/duonest/widget/) sprawdza obecność widżetów przed pobieraniem danych. [WidgetKit](../../ios/App/DuoNestWidget/) współdzieli równoczesne odczyty tego samego adresu dla tej samej sesji. Po błędzie odczytu prosi system o ponowienie po 5 minutach. Ostateczny termin zależy od systemu. Odpowiedź 401, 403 lub 426 na odczyt widżetu unieważnia jego sesję i usuwa zapisane dane wszystkich trzech funkcji.

Aplikacja na iOS i Androidzie przekazuje status zwierzaka oraz portret po zapisaniu sesji widżetu dla bieżącego konta i pary. Jeśli widżet jest zainstalowany, a para z włączoną funkcją zwierzaka nie ma jeszcze zapisu opieki, aplikacja inicjalizuje go przez istniejącą akcję `pet/read`. Widżet odświeża stan także przez `GET /api/widget/pet`. Android umieszcza klatki w `RemoteViews`, dzięki czemu po ponownym otwarciu widżetu program uruchamiający nie potrzebuje dostępu do plików aplikacji. [Renderowanie portretu](../../components/DuoPetWidgetRenderer.client.vue), [odczyt danych](../../functions/src/petWidget.ts).

Zakładka zwierzaka przygotowuje pierwszą klatkę wybranego gatunku i wstrzymuje rysowanie poza ekranem. Pokój, garderoba i sklep korzystają z jednego odtwarzacza Rive. Pokój odsłania postać po wyrenderowaniu stroju. Miniatury dla garderoby i sklepu pozostają w pamięci tylko podczas bieżącej sesji aplikacji. [Odtwarzacz](../../components/DuoPetCharacter.vue), [podglądy](../../utils/petRive.ts), [garderoba](../../composables/useDuoPetWardrobe.ts).

[Sklep](../../components/DuoPetShop.vue) przechowuje przymiarkę i koszyk lokalnie. Podgląd nakłada po jednym dodatku na kategorię, a koszyk może zawierać różne warianty. Akcja `pet/buy-accessory` przyjmuje pojedyncze `itemId` i `priceDiamonds` albo tablicę `items` z tymi polami. [Transakcja zakupu](../../functions/src/petWardrobeMutations.ts) sprawdza ofertę, potwierdzone ceny i saldo pary. Pobiera diamenty tylko za brakujące dodatki, aktualizuje wspólną garderobę i zwiększa jej rewizję raz na zakup. Błąd anuluje cały zakup. Zapisany strój zmienia się dopiero po założeniu dodatków w garderobie.

Obie osoby w tym samym pokoju zwierzaka widzą ruch przedmiotów i gesty zapisane w RTDB. Klient [przelicza położenie przedmiotów](../../utils/petLive.ts) względem zwierzaka i krawędzi pokoju, żeby wskazać to samo miejsce na ekranach o różnych proporcjach. Po przejściu aplikacji w tło klient przerywa gesty. Po wznowieniu przywraca podgląd ruchu, pomijając odtworzone już odbicia i karmienie.

Przejęcie przedmiotu przydziela nowy identyfikator uchwytu w transakcji. Stan wygasa po braku aktywności, a rozpoczęte podanie jedzenia tymczasowo blokuje przejęcie porcji. Po upuszczeniu jedzenia aplikacja pokazuje przewidywaną zmianę statystyk. Nowsza rewizja stanu zastępuje podgląd, a błąd lub utrata porcji go anuluje. Mutacja `pet/care` zapisuje zapas i postęp opieki. [Podgląd statystyk](../../composables/useDuoPetCare.ts), [nasłuch i przejęcie](../../composables/useDuoPetLive.ts), [reguły RTDB](../../database.rules.json), [zapis opieki](../../functions/src/petCareMutations.ts).

JSON błędów zależy od endpointu. `callApi` rozpoznaje kilka dotychczasowych kształtów i odczytuje `Retry-After` dla 429. Przy zmianie kontraktu sprawdź dokładne żądanie, wynik, limity, odpowiedzi błędu i starszych klientów natywnych. Warianty odpowiedzi szafy pet zależą już od parametrów `rendering` i `assets`. [Przetwarzanie odpowiedzi](../../composables/useFirebaseBridge.ts), [endpoint mutacji](../../functions/src/index.ts).

### Jedzenie w lodówce

W [Lodówce](../../components/DuoPetFridge.vue) zakładka **Sklep** wysyła `pet/buy-food` przez `POST /api/duo/mutate`. Pole `priceCoins` oznacza cenę jednostkową, a `quantity` liczbę sztuk jednego produktu od 1 do 99. [Serwer](../../functions/src/petCareMutations.ts) sprawdza członkostwo w parze, dostępność produktu dla gatunku, cenę i saldo. W jednej transakcji odejmuje łączną cenę z `pet_wallet` i zwiększa `pet_food_stock` pary o kupioną liczbę sztuk. Ponowienie z tym samym `requestId` wymaga zgodności produktu, ceny i liczby sztuk z potwierdzeniem w `pet_care_requests`. Brak `quantity` w starszych żądaniach i potwierdzeniach oznacza jedną sztukę.

Odczyt zwierzaka i lodówki, zakup jedzenia lub dodatków, wyjęcie porcji i karmienie zwracają w `inventory` stan portfela, zapasy oraz ich wspólną wersję. Lodówka stosuje te dane przed wyświetleniem potwierdzenia. Przy ponowieniu zakupu serwer zwraca bieżący stan. [Klient](../../utils/partnershipSync.ts) porównuje `pet_inventory_revision` dla tej samej pary niezależnie od `pet_care.revision`. Po zakończeniu gry widok zwierzaka pobiera stan przez `pet/read`.

W zakładce **Zapasy** akcja `pet/take-food` sprawdza, czy porcja jest dostępna. [Jadalnia](../../components/DuoPetTab.vue) pokazuje ją obok zwierzaka i synchronizuje jej położenie przez [RTDB](../../composables/useDuoPetLive.ts). Odłożenie porcji kończy tę interakcję. Dopiero `pet/care` z `kind: food` zużywa jedną sztukę i aktualizuje statystyki we wspólnej transakcji. Dzięki temu przerwane karmienie zachowuje zapasy.

## Przykład analizy wpływu

Zmiana formatu punktów zadań obejmuje formularz i typy, reguły bezpośredniego tworzenia zadania, transakcyjne naliczanie i cofanie nagrody, stan punktów profilu, poziom Gniazdka i warunek odbioru kamienia milowego. Proponowana weryfikacja na dwóch kontach emulatora obejmuje ukończenie, powtórzenie tej samej operacji, cofnięcie przez partnera, zmianę listy bez przeładowania i odmowę dostępu spoza pary. Plan dotyczy hipotetycznej zmiany. [Ekran](../../pages/tabs/tasks.vue), [typy](../../types/duo.ts), [reguły](../../firestore.rules), [mutacje](../../functions/src/duoMutations.ts), [stan](../../composables/duo/state.ts).

## Przykładowy plan małej funkcji full-stack

Cel próby projektowej to wspólne przypinanie aktywnego zadania, widoczne u obojga partnerów. W sprawdzonym kodzie listy zadań i modelu nie znaleziono takiej operacji. Plan jest przykładem użycia mapy. [Ekran](../../pages/tabs/tasks.vue), [typ](../../types/duo.ts), [composable](../../composables/duo/useTasks.ts).

1. Uzgodnij kolejność listy i zachowanie zadania po ukończeniu. Rozszerz `TaskItem` o opcjonalne `pinned`, gdzie brak wartości oznacza zadanie nieprzypięte. Pozostaw obecne sortowanie wewnątrz grup.
2. Wykorzystaj istniejącą ścieżkę edycji zadania przez Firestore, jeśli przypięcie pozostaje prostą zmianą pola. Dodaj walidację typu i dopuszczalność aktualizacji w regułach. Jeśli wymaganie obejmie warunek bazujący na innych dokumentach, rozważ mutację serwerową wraz z transakcją. [Composables zadań](../../composables/duo/useTasks.ts), [reguły](../../firestore.rules), [mutacje](../../functions/src/duoMutations.ts).
3. Dodaj akcję w istniejącym menu oraz lokalne uporządkowanie listy na podstawie stanu zwracanego przez subskrypcję. Pozostaw zapytanie Firestore i jego indeks. [Ekran](../../pages/tabs/tasks.vue), [subskrypcje](../../composables/duo/useRealtimeSync.ts), [indeksy](../../firestore.indexes.json).
4. W emulatorze sprawdź wcześniejszy dokument bez pola, synchronizację w parze, odmowę dla obcego konta, ponowienie zapisu oraz ukończenie i cofnięcie ukończenia przypiętego zadania. Na uruchomionym ekranie sprawdź też fokus, etykietę akcji i aktualizację po ponownym połączeniu. [Tryb emulacji](../../scripts/dev.ts), [[DESIGN]].
