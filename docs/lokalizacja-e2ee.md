---
title: Lokalizacja DuoNest i migracja do E2EE
date: 2026-12-06
source_commit: 272fd8bb4c4167a40b07d7a4dd8683c50742a3e8
status: in-progress
tags:
  - duonest
  - architecture
  - location
  - privacy
---

# Lokalizacja DuoNest i migracja do E2EE

## Audyt i stan prac

Sprawdzono [[ios-location-widget]], [[audyt-udostepniania-lokalizacji]], [[audyt-lokalizacji-sesje-czasowe]] i [[audyt-lokalizacji-produkcja-2026-12-04]]. Lokalny [[CODE_INDEX]] był z innego commita. Przepływy potwierdzono w źródłach w katalogu roboczym.

Gniazdko montuje `DuoLocationCard`. `useDuoLocation` i plugin klienta obserwują ostatni punkt i stan prośby w Firestore. Domyślna i czasowa zgoda dotyczą pojedynczych odczytów. Wchodzi tu zarówno pomiar pierwszego punktu, jak i późniejsze odświeżenia. `firebase.json` kieruje `/api/**` do Express. Nuxt przekazuje te same ścieżki do Functions w trybie emulatorów. [Karta i composable](../components/DuoLocationCard.vue) · [Plugin klienta](../plugins/duo-location.client.ts) · [Endpointy](../functions/src/index.ts).

Na iOS prośba trafia przede wszystkim do istniejącego Location Push Service Extension. Android odbiera FCM i uruchamia pojedynczą pracę w `DuoLocationWorker`. Wciąż istnieje `DuoMovementReceiver`, z nowym użyciem w rejestratorze historii. Poprzedni widget korzystał z autoryzowanego odczytu serwera i aktualizacji po zmianie punktu. Zapis poprzedniego pomiaru, dystans widgetu oraz geokodowanie są granicami migracji. [LPSE](../ios/App/DuoLocationPush/LocationPushService.swift) · [Worker Android](../android/app/src/main/java/com/belka/duonest/DuoLocationWorker.java) · [Widget klienta](../plugins/native-widget.client.ts) · [Widget API](../functions/src/widgetAccess.ts).

Rejestrator działa natywnie, osobna zgoda jest domyślnie wyłączona, a właściciel może otworzyć trasę, statystyki i odtwarzanie na instalacji posiadającej klucz. Partner może otrzymać wybrane dane po potwierdzeniu klucza i osobnej zgodzie. Odbiór pełnego przepływu na fizycznych urządzeniach pozostaje otwarty. [iOS](../ios/App/App/DuoLocationHistory.swift) · [Android](../android/app/src/main/java/com/belka/duonest/DuoHistoryService.java) · [Interfejs](../components/DuoLocationHistory.vue) · [Przetwarzanie lokalne](../shared/locationTrip.ts).

## Kontrakt obecnego etapu

| Granica | Działanie |
| --- | --- |
| Zgoda | `POST /api/location/history` obsługuje status, start, stop, retencję, listę, szczegóły i usuwanie. Start wymaga zweryfikowanego klienta natywnego i aktualnego Gniazdka. Odczyt i usuwanie własnej historii pozostają dostępne po rozłączeniu. |
| Urządzenie | Jedna aktywna sesja na konto, do siedmiu dni. Start wymienia uwierzytelnioną sesję za osobny sekret o zakresie uploadu i odwołania. Serwer przechowuje hash sekretu. Rotacja i rozłączenie blokują poprzedni sekret. |
| Upload | `POST /api/location/history/upload` z `Authorization: Bearer <uid>:<token>`. Wersja zewnętrzna 2 zawiera wyłącznie losowy `tripId` oraz `owner: { keyId, nonce, ciphertext }`. Natywne urządzenie szyfruje wewnętrzny pakiet pomiarów. Retry korzysta z tego samego identyfikatora. |
| Szyfrowanie | AES-256-GCM, losowy nonce 96 bitów, tag 128 bitów dołączony do szyfrogramu. AAD w UTF-8 ma postać `duonest.location.history.v2|<uid>|<tripId>|<keyId>|owner`. Kodowanie base64url bez paddingu. Klucz jest lokalny dla konta i instalacji. Odszyfrowanie odbywa się w pluginie natywnym. |
| Dane serwera | `location_history_consents/{uid}/location_history_trips/{tripId}`. Poza obwiednią zapisuje jedynie wersję, czas przyjęcia i wygaśnięcia. Serwer widzi również konto, stan zgody, rozmiar i rytm wysyłek. Reguły blokują bezpośredni dostęp klienta. |
| Retencja | 7, 30 lub 90 dni od przyjęcia na serwer. Krótsza retencja od razu zawęża odczyt i ustawia wcześniejsze terminy TTL. Usunięcie pozycji pozostawia na czas ważności starej sesji dokument bez szyfrogramu, aby ponowienie pakietu jej nie przywróciło. TTL działa asynchronicznie. [Firestore TTL](https://firebase.google.com/docs/firestore/ttl). |
| Odczyt | Tylko dla właściciela. Paginacja po czasie przyjęcia i identyfikatorze. Lokalny klient filtruje według faktycznej daty podróży. Szczegóły, wykres i odtwarzanie korzystają z lokalnych obliczeń. Tło mapy trasy jest lokalne i nie pobiera kafelków według współrzędnych podróży. |

Odzyskanie historii na innym telefonie wymaga wcześniej zapisanej kopii, kodu właściciela i akceptacji partnera. Użytkownik może usunąć wszystkie zaszyfrowane pozycje z konta. Eksport własnej historii jest jawny na urządzeniu, z inicjatywy właściciela. Cofnięcie dostępu blokuje przyszłe odczyty od serwera. Kopie wcześniej odebrane przez partnera mogą pozostać na jego urządzeniu.

### Działanie natywne

- **iOS.** Core Location używa znacznych zmian pozycji, wizyt i regionu przy postoju. Core Motion pomaga dobrać profil, gdy proces otrzymuje zdarzenia. W ruchu rejestrator dobiera filtr odległości, próbki i dokładność. Kolejka offline korzysta z chronionych plików oraz transferu URLSession w tle. Always i pełna dokładność są warunkiem rejestracji. Wznowienie zależy od systemu, pierwszego odblokowania i uprawnień. LPSE zachowuje zakres odczytu pojedynczego. [Apple, lokalizacja w tle](https://developer.apple.com/documentation/corelocation/handling-location-updates-in-the-background) · [Apple, autoryzacja](https://developer.apple.com/documentation/corelocation/requesting-authorization-to-use-location-services).
- **Android.** Fused Location Provider, Activity Recognition Transition, widoczna usługa typu location z akcją zatrzymania, kolejka zabezpieczona Android Keystore i WorkManager do wysyłki. Start wymaga aktywacji na pierwszym planie, dokładnej lokalizacji i dostępnego powiadomienia. Wznowienie z tła zależy od uprawnień, dostępnego sygnału ruchu i ograniczeń uruchomienia FGS. Po blokadzie systemowej użytkownik wraca do aplikacji. [Android, ograniczenia FGS](https://developer.android.com/develop/background-work/services/fgs/restrictions-bg-start) · [Android, lokalizacja w tle](https://developer.android.com/training/location/background).

## Migracja, wydanie i rollback

1. W projekcie demonstracyjnym użyć bieżących reguł i indeksów. Fizyczne środowisko testowe wymaga testowej instalacji z konfiguracją Firebase/App Check dla środowiska testowego. Przed zbudowaniem tej instalacji dopasować origin w `utils/duoApiClient.ts` i dozwolony host w natywnych walidatorach. Nie przenosić tej zmiany do buildu wydania. Endpointy uploadu i odwołania mają odpowiedzieć na docelowych adresach bez przekierowań. Zwykła lokalna przeglądarka sprawdza widoki i logikę.
2. Tryb szyfrowany wymaga jednocześnie `DUO_LOCATION_HISTORY_ENABLED=true` w środowisku Functions i dokumentu serwerowego `location_security/config` z polem `e2eeOnly: true`. Wdróż Functions, reguły i indeksy przed przełączeniem dokumentu. Wydanie Androida 1.0.9 wymaga weryfikacji podpisanego APK na publicznym Hostingu przed włączeniem trybu produkcyjnego i podniesieniem minimum w Remote Config. Klient nie może zmienić dokumentu. Niejednoznaczna wartość blokuje obie ścieżki.
3. `e2eeOnly: true` blokuje starsze odczyty i zapisy na żądanie, bezpośredni odczyt pozycji w Firestore, odczyt położenia widgetu i planowanie jego prób. Starsza instalacja może jeszcze spróbować wysłać już zlecony pakiet przez HTTPS. Serwer go odrzuci. Gate nie usuwa już zapisanych jawnych punktów, w tym starych zgód bez krótkiego terminu, ani wcześniej odebranych kopii offline. Wydanie pełnej migracji wymaga zatwierdzonego wygaszenia tych zgód oraz osobno autoryzowanego sprzątnięcia dokładnych danych z bieżącego zbioru i objęcia kopii zapasowych retencją.
4. Apple Developer i Xcode wymagają weryfikacji podpisanego targetu hosta, `Location updates` w tle, tekstów Always/Motion, App Groups i LPSE zgodnie z [[ios-location-widget]]. Sprawdzić manifest prywatności, etykiety, opis działania w tle, odpowiedź dotyczącą zgodności eksportowej szyfrowania i demo dla App Review. [Wytyczne App Review](https://developer.apple.com/app-store/review/guidelines/) · [App Store Connect i szyfrowanie](https://developer.apple.com/help/app-store-connect/reference/app-information/export-compliance-documentation-for-encryption).
5. Google Play wymaga ujawnienia użycia lokalizacji w tle przed prośbą o uprawnienia, deklaracji usług foreground i aktualnych danych Safety. Test produkcyjny musi użyć właściwej sygnatury Play Integrity. [Polityka lokalizacji Google Play](https://support.google.com/googleplay/android-developer/answer/9799150).
6. Firebase wymaga działającego App Check, powiązanych reguł, wyłączenia indeksu pola dużego szyfrogramu i aktywnych polityk TTL z `firestore.indexes.json`. Start historii i operacje udostępniania wymagają zweryfikowanej aplikacji natywnej także przy wyłączonym globalnym egzekwowaniu App Check. Dla APK z Hostingu Play Integrity dopuszcza instalację spoza Google Play i wymaga `MEETS_DEVICE_INTEGRITY`. Trzeba zweryfikować kopie zapasowe, PITR, dostęp operatorów i metadane żądań. Geokodowanie, map matching i reklamy nie odbierają odszyfrowanej historii.
7. Rollback zgodny z E2EE wyłącza nowe nagrywanie przez `DUO_LOCATION_HISTORY_ENABLED=false`, pozostawiając odczyt i usuwanie własnych szyfrogramów oraz `e2eeOnly: true`. Ustawienie `e2eeOnly: false` przywraca dawny protokół i wcześniej istniejące ważne zgody. To nie jest rollback zachowujący E2EE.

## Udostępnianie partnerowi

Nadawca wybiera zakres zgody i przekazuje klucz osobiście. Odbiorca może wpisać kod lub odczytać QR z obrazu i potwierdzić go na swoim telefonie. Telefon nadawcy szyfruje pojedynczy odczyt oraz wybrane podróże. Osobna opcja pozwala automatycznie dołączać szyfrogram partnera do podróży rejestrowanych w sesji rozpoczętej po potwierdzeniu zgody. Backend sprawdza aktualne członkostwo i zgodę przy publikacji i odczycie. Zaszyfrowany odczyt ma maksymalnie 15 minut ważności. Partner może wysłać prośbę z mapy, a nadawca odpowiada w aplikacji.

Widok Lokalizacja w Gniazdku łączy mapę, znaczniki z dokładnością i czasem pomiaru, historię, zapisane miejsca oraz zarządzanie zgodami. Historia zawiera podsumowania dzienne, tygodniowe i miesięczne z dostępnych pomiarów. Zapisane miejsca są szyfrowane i przechowywane lokalnie na urządzeniu.

Udostępnianie obsługuje `POST /api/location/sharing`. W trybie E2EE mapa używa siatki lokalnej. Dostawca map nie dostaje żądania kafelków dla prywatnej pozycji. W trybie starszym aplikacja nadal korzysta z dotychczasowej mapy po potwierdzeniu trybu przez serwer.

Gdy kafelki w przeglądarce są niedostępne, mapa zachowuje znaczniki na neutralnym tle i pozwala ponowić pobranie podkładu. Lokalny podgląd syntetycznej pary korzysta z osobno przygotowanego fragmentu danych Warszawy z OpenFreeMap i zachowuje oznaczenie OpenMapTiles oraz OpenStreetMap. Aplikacja nie używa tego zasobu do wyświetlania danych rzeczywistych użytkowników.

## Utrata telefonu i odzyskiwanie historii

Przy pierwszym wejściu do Lokalizacji po potwierdzeniu klucza z partnerem DuoNest proponuje zapisanie kodu odzyskiwania. Klucz można potwierdzić wyłącznie w celu odzyskiwania historii, bez udostępniania pozycji ani podróży. Kod jest losowy i ma 256 bitów. Telefon szyfruje identyfikator i sekret klucza właściciela w pakiecie związanym z kontem, parą i identyfikatorem kopii. Klucz partnera zabezpiecza zewnętrzną obwiednię. Kopia trafia na serwer po wybraniu „Mam zapisany kod”. Zapisany kod znika z ekranu.

Na nowym telefonie właściciel loguje się na to samo konto i otwiera sekcję odzyskiwania. Prośba jest ważna przez 15 minut. Partner na telefonie z potwierdzonym kluczem widzi prośbę w aplikacji, porównuje krótki kod i zatwierdza jej wykonanie. Odsyła wewnętrzny szyfrogram, który właściciel otwiera kodem awaryjnym. Serwer wiąże odbiór z losowym sekretem prośby przechowywanym na urządzeniu, z którego ją wysłano. Zakończenie usuwa dane prośby, a rozłączenie pary usuwa kopię. Rejestrator nie inicjalizuje nowego klucza na telefonie, na którym jest dostępna kopia do odzyskania.

Przywrócenie obejmuje zsynchronizowane podróże dostępne jeszcze w ramach retencji. Lokalna kolejka i zapisane wyłącznie na urządzeniu miejsca nie są częścią tej kopii. Partner musi zachować dostęp do telefonu z kluczem służącym do zatwierdzania. Wymiana tego telefonu lub wyczyszczenie klucza może uniemożliwić odzyskanie. Przy prośbie nie jest wysyłany push. Status jest widoczny w otwartym widoku Lokalizacja.

## Dalsza praca

1. Sprawdzić odzyskiwanie na fizycznych telefonach w obu kierunkach między platformami. Przygotować odzyskiwanie na wypadek utraty dostępu również do telefonu partnera oraz obsługę wielu instalacji.
2. Przenieść odczyt na żądanie, ostatnią pozycję i autoryzowane live na nowe obwiednie z identyfikatorem żądania, wersją zgody i odbiorcą uwierzytelnionymi jako AAD. Klucze odbiorców muszą być zweryfikowane przed udostępnieniem LPSE, aplikacji i widgetom. Widget oblicza dystans lokalnie, a push niesie wyłącznie sygnał bez pozycji. Zweryfikować automatyczne wygaszanie kopii widgetów na obu platformach.
3. Dodać wykrywanie wizyt, zgody na zdarzenia i alerty partnera, korektę aktywności, obsługę wieloczęściowych wielogodzinnych tras i wydajne miniatury. Zdarzenia wrażliwe generować na urządzeniu, a ewentualne powiadomienie odszyfrować u odbiorcy. Mapy bazowe, geokodowanie, dopasowanie do dróg i statystyki między urządzeniami wymagają osobnego projektu prywatności. Produkcyjne zapytania o kafelki lub adres umożliwiają dostawcy wnioskowanie o miejscu.
4. Zatwierdzić zakres RODO, retencję kopii i ujawnień sklepowych oraz przeprowadzić niezależny przegląd kryptografii. E2EE chroni treść między zaufanymi urządzeniami. Uprawniony system, zmodyfikowana aplikacja, eksport i uprzywilejowany WebView mogą zobaczyć odszyfrowaną treść. Klucz pozostaje w kodzie natywnym.

## Odbiór na urządzeniach

Po rozszerzeniu udostępniania przeszły 42 testy Functions uruchomione sekwencyjnie z emulatorami Auth i Firestore, 14 testów klienta i przetwarzania tras oraz 6 testów instrumentacyjnych Androida na API 37. Sprawdzono składnię 12 źródeł Swift i konfigurację projektu oraz widok mapy na szerokościach 390 i 1280 px z danymi syntetycznymi. Test przeglądarkowy potwierdził zmianę stanu po wysłaniu prośby o odczyt. Wymiana klucza między telefonami i jazda z wygaszonym ekranem pozostają do sprawdzenia na urządzeniach fizycznych.

Zapis lokalnej weryfikacji obejmuje build Functions i Nuxt, 41 testów Functions z działającymi emulatorami Auth i Firestore oraz 14 przypadków algorytmu, formatu szyfrowania, replay i wygaszania pozycji. Android przeszedł budowę APK aplikacji i testów, 9 testów JVM i 5 instrumentacyjnych na emulatorze API 37. Przykładowy przebieg Androida obejmuje chroniony klucz, trwały zapis kolejki i otwarcie obwiedni. Na iOS sprawdzono składnię źródeł Swift, plisty i rejestrację źródeł w projekcie. Testy Swift w `ios/tests/DuoHistoryTests.swift` wymagają wykonania na macOS. Odbiór testowego buildu iOS, pełny przepływ natywnej rejestracji z serwerem i pomiary energii pozostają osobnymi zadaniami.

Na dwóch syntetycznych kontach i podpisanych instalacjach nagrać 30 minut jazdy z zablokowanym ekranem, tunel, co najmniej cztery minuty postoju, krótki spacer po wyjściu, brak sieci i późniejszą synchronizację. Sprawdzić prawdziwe czasy, rozpoznanie aktywności, przerwę w tunelu, pojedynczy upload, wykres i replay. Powtórzyć przy Android Doze, ograniczeniach producenta, po force stop, restarcie i pierwszym odblokowaniu. Oddzielić wynik z uprawnieniami pełnymi od odmowy i trybu przybliżonego. Osobno sprawdzić odwołanie zgody przez system, zatrzymanie z powiadomienia, rozłączenie pary, zmianę konta, uśpienie w czasie eksportu, wyczerpanie baterii i zmianę urządzenia. Jedna próbka w tunelu nigdy nie odtwarza brakującej geometrii.

Macierz iOS → iOS, Android → Android, iOS → Android i Android → iOS dla udostępniania, LPSE i widgetów jest kryterium po ich migracji. Przy dacie blisko północy sprawdzić przedział w lokalnej strefie, zmianę strefy i dzień zmiany czasu. Odtworzyć także rozruch z brakiem akceptacji powiadomień i brak środków OS do wybudzenia.

Na tych samych telefonach powtórzyć pięć kontrolowanych prób. Doba przy wyłączonej historii, doba postoju z aktywną historią, doba zwykłego ruchu, długa jazda i ruch z otwartą mapą na drugim urządzeniu po migracji. Zapisać wersję OS, profil, procent baterii, czas aktywnej lokalizacji i wolumen sieci. Na iOS użyć Instruments Energy Log i logów lokalizacji bez współrzędnych. Na Androidzie użyć Perfetto, Battery Historian lub `adb shell dumpsys batterystats`. Brak pomiarów energii z fizycznych urządzeń na tym etapie.

## Szacunek infrastruktury

Model obejmuje prywatną historię. Założenia miesięczne na aktywnego użytkownika obejmują 40 podróży, 200 obserwacji na podróż, 40 uploadów po około 20 KiB po zakodowaniu, 70 pobranych obwiedni, około 370 odczytów, 140 zapisów z licznikami, 40 usunięć TTL i 30 dni retencji. Zakładam zero geokodowań i zero sieciowych kafelków historii.

| MAU | Uploady | Odczyty / zapisy | Retencja danych | Dane do klienta | Model kosztu miesięcznego |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 000 | 40 000 | 370 000 / 140 000 | 0,76 GiB | 1,34 GiB | ok. 0,78 USD |
| 10 000 | 400 000 | 3,7 mln / 1,4 mln | 7,63 GiB | 13,35 GiB | ok. 7,80 USD |
| 100 000 | 4 mln | 37 mln / 14 mln | 76,29 GiB | 133,51 GiB | ok. 77,95 USD |

Użyte stawki modelowe to 0,06 USD za 100 tys. odczytów, 0,18 USD za 100 tys. zapisów, 0,02 USD za 100 tys. usunięć, 0,18 USD za GiB-miesiąc i 0,12 USD za GiB transferu. To szacunek bez darmowych limitów, wywołań Functions, usług Auth, kopii, dodatkowych prób, wpisów indeksów i rozliczenia podatkowego. Stawki wdrożeniowe trzeba sprawdzić dla lokalizacji bazy, routingu transferu i planu. Udostępnianie historii i live mają osobny koszt pobrań, transferu i usług powiadomień. [Firestore Standard](https://cloud.google.com/firestore/pricing) · [Limity bazy](https://firebase.google.com/docs/firestore/quotas).
