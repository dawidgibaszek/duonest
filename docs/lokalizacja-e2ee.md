---
title: Lokalizacja DuoNest
aliases:
  - Lokalizacja DuoNest i migracja do E2EE
tags:
  - duonest
  - architecture
  - location
  - privacy
---

# Lokalizacja DuoNest

## Widok mapy

Gniazdko i szczegóły podróży dobierają podkład według platformy. Przeglądarka korzysta z Leaflet i kafelków OpenStreetMap, Android z Google Maps, a iOS z MapKit. Podgląd testowy może używać lokalnego podkładu Warszawy z syntetycznymi odczytami. Kamera podkładu mapy korzysta z przybliżenia i oglądanego obszaru. Dane o tym obszarze mogą trafić do dostawcy mapy. [Komponent mapy](../components/DuoLocationMap.vue).

Pod mapą jeden przewijany panel zawiera ostatnie odczyty obu osób, ustawienia udostępniania, historię podróży i zapisane miejsca na telefonie. Sekcje można rozwijać w panelu. Mapa zachowuje ostatni dostępny pomiar wraz z wiekiem i dokładnością. W historii geometria jest renderowana z pomiarów, a przerwy w rejestrowaniu pozostają widoczne. Na iOS po otwarciu szczegółów podróży MapKit wyświetla trasę. Po opuszczeniu szczegółów wraca do mapy bieżących pozycji. Lokalne zapisane miejsca pozostają w pamięci aplikacji.

Nowe miejsce można zapisać z bieżącej pozycji lub wybrać z wyników wyszukiwania adresu. Wpisany tekst trafia do systemowej usługi geokodowania po użyciu przycisku „Szukaj”. Wybrany adres jest opcjonalnym polem w istniejącym magazynie zapisanych miejsc na telefonie.

W przeglądarce panel służy do przeglądania ostatnich odczytów i zsynchronizowanej historii. Zakładka Pozycje pokazuje tam stałą wartość 100% przy obu osobach. Nowe odczyty na żądanie, zmiany udostępniania i historii oraz zapisane miejsca są dostępne w panelu aplikacji mobilnej.

## Zgody i dane

- Udostępnianie bieżącej pozycji wymaga włączenia w ustawieniach lokalizacji. Telefon odpowiada na prośby uprawnionej osoby w granicach uprawnień systemowych. Mapy i widżety korzystają z odczytu na żądanie. [[ios-location-widget]].
- Android i iOS mogą dołączyć poziom baterii (`battery_percent`, liczba całkowita od 0 do 100) do istniejącego zapisu ostatniej pozycji. W aplikacji jest widoczny razem z tym odczytem w zakładce Pozycje, w granicach tej samej zgody i terminu ważności. Gdy brak wartości, panel pokazuje kreskę. [[DATABASE]].
- Osobna zgoda uruchamia rejestrowanie historii na telefonie. Rejestrator zapisuje pomiary lokalnie w trakcie podróży. Gotowa trasa trafia przez HTTPS do historii po zakończeniu rejestrowania i synchronizacji. Start wymaga zweryfikowanej aplikacji natywnej i aktualnego Gniazdka. Serwer wydaje odwoływalny sekret sesji, ważny maksymalnie siedem dni. [Obsługa historii](../functions/src/locationHistory.ts).
- Gdy poprawne pomiary przestają napływać w trakcie podróży, aktywny rejestrator domyka trasę z zebranych punktów po dłuższej przerwie. Zapis trafia do kolejki synchronizacji bez oczekiwania na następny pomiar. [Rejestrator Androida](../android/app/src/main/java/com/belka/duonest/DuoHistoryService.java), [rejestrator iOS](../ios/App/App/DuoLocationHistory.swift).
- Ponowne wczytanie profilu zachowuje sesję rejestratora. Po powrocie do aplikacji telefon sprawdza aktualność zgody na serwerze. Przy braku sieci gotowe trasy czekają lokalnie na kolejną próbę w okresie ważności sesji. Telefon uznaje wysyłkę za udaną po otrzymaniu potwierdzenia zapisu. Ponowna wysyłka tego samego identyfikatora zachowuje jedną kopię. [Obsługa sesji](../plugins/duo-location.client.ts), [obsługa wysyłki](../functions/src/locationHistory.ts).
- Przy ciągłym ruchu Android zamyka część podróży po 1000 pomiarach, a iOS po 1200. Kolejna część zaczyna się od ostatniego punktu poprzedniej. W historii takie części mają osobne wpisy.
- Gdy kolejne pomiary podczas wolnego spaceru mieszczą się w granicach błędu GPS, historia sprawdza także przemieszczenie między bardziej oddalonymi pomiarami. Dotyczy to ciągłych zapisów, w których kilka różnych pozycji potwierdza ruch. [Przetwarzanie trasy](../shared/locationTrip.ts).
- Tryb oszczędnościowy ogranicza częstotliwość pomiarów. Na Androidzie wykryty ruch i potwierdzanie postoju nadal korzystają z odczytów o wysokiej dokładności. Podróż z wiarygodnymi, lecz rzadkimi pomiarami pozostaje w historii. Dystans obejmuje tylko odcinki z pomiarami, a mapa oznacza przerwy w rejestrowaniu. [Rejestrator Androida](../android/app/src/main/java/com/belka/duonest/DuoHistoryService.java), [przetwarzanie pomiarów](../shared/locationTrip.ts).
- Zsynchronizowana historia jest dostępna po zalogowaniu się na konto. Użytkownik może udostępnić pojedynczą podróż albo historię aktualnej pary. Udostępnione dane obejmują trasę, czasy i statystyki. Funkcja serwerowa sprawdza aktualny dostęp, a reguły Firestore blokują bezpośredni dostęp do dokumentów. Po rozłączeniu pary nowe odczyty udostępnionej historii są blokowane.
- Użytkownik może eksportować i usuwać podróże oraz ustawić retencję na 7, 30 lub 90 dni. Skrócenie retencji ogranicza odczyt od razu. Usuwanie przez TTL działa asynchronicznie. [[DATABASE]].

## Wydanie i przełączenie

1. Przetestuj nowego klienta z emulatorami Auth i Firestore. Zweryfikuj podpisane instalacje Androida i iOS, odczyt pozycji i mapy, podróż z wygaszonym ekranem, synchronizację po powrocie sieci, udostępnianie i cofnięcie dostępu.
2. Przed wdrożeniem Functions ustaw wymagany parametr `DUO_LOCATION_HISTORY_ENABLED` w `functions/.env.<project-id>`. W produkcyjnym projekcie `duonest-38dc2` ustaw `true`. Po wdrożeniu sprawdź wartość parametru w aktywnej rewizji API oraz gotowość indeksów historii i TTL `location_history_trips.expiresAt`.
3. Wydaj odpowiadające sobie klienty. Aktualizacja wymaga ponownego włączenia udostępniania bieżącej pozycji oraz rejestrowania. Wersja sesji uniemożliwia użycie starych uprawnień zapisanych przed migracją. Widżet lokalizacji może wymagać ponownego uruchomienia z aplikacji. Starszy klient może sprawdzić tryb mapy przez odpowiedź zgodności `POST /api/location/sharing` z akcją `status`. Pozostałe akcje na tej ścieżce są wyłączone.
4. Starsze zaszyfrowane podróże pozostają w starej kolekcji zgodnie z jej retencją. Nowy klient nie otwiera ich ani nie konwertuje na pomiary. Użytkownik, który potrzebuje ich kopii, może wyeksportować je w poprzednim kliencie przed przełączeniem, na instalacji z kluczem. W nowym systemie kod odzyskiwania i wymiana kluczy nie są potrzebne.
5. Przy wycofaniu wydania zachowaj dane obu wersji. Wyłączenie `DUO_LOCATION_HISTORY_ENABLED` blokuje nowe sesje i uploady nowego protokołu. Przywracając poprzednie Functions i reguły, zweryfikuj poprzedni tryb oraz dostępność zgodnego klienta. Pełne wdrożenie i rollback wymagają osobnej autoryzacji.

## Sprawdzenie na fizycznych urządzeniach

Na testowej parze sprawdź pozycję z detalami po obu stronach, udostępnienie i cofnięcie dostępu do pojedynczej trasy, zmianę telefonu, wylogowanie i rozłączenie pary. Nagraj przejazd z postojem, tunel, odcinek bez internetu oraz późniejszą synchronizację. Sprawdź zachowanie po cofnięciu uprawnienia, force stopie i zmianie dokładności lokalizacji. Uruchom próbę na obu platformach oraz we wszystkich kierunkach wymiany między nimi.
