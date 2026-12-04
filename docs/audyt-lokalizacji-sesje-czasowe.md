---
title: Audyt czasowego udostępniania lokalizacji
date: 2026-12-04
tags:
  - lokalizacja
  - audyt
---

# Audyt czasowego udostępniania lokalizacji

> [!note] Stan historyczny
> Ten audyt opisuje sesje godzinne. Aktualny kontrakt zgody do odwołania i automatycznych prób z widżetów opisuje [[ios-location-widget]].

Zakres obejmuje włączenie zgody, pierwszy pomiar, żądanie drugiej osoby, zapis, mapę, wygaszanie oraz widżety iOS i Androida. Poprzedni stan opisują [[audyt-udostepniania-lokalizacji]] i [[audyt-lokalizacji-produkcja-2026-12-04]].

| Priorytet | Ustalenie | Zmiana |
|---|---|---|
| Wysoki | Wznowienie mogło przywracać ważność zgody na 90 dni. Tryb ruchu pozwalał urządzeniu automatycznie publikować pozycję. | Jawna sesja na godzinę z jednym terminem na serwerze i telefonie. Wznowienie ani rejestracja transportu go nie przesuwają. Usunięto tryb ruchu. |
| Wysoki | Mapa liczyła ważność od wieku odczytu. Odczyt w pamięci mógł przetrwać termin zgody lub odrzucenie subskrypcji. | Punkt jest związany z aktualną sesją. Reguły i API widżetu sprawdzają członkostwo, zgodę i wygaśnięcie. Mapa czeka na odczyt z serwera i usuwa punkt w jego terminie. |
| Wysoki | Opóźniona praca po zmianie zgody albo instalacji mogła kosztować pomiar, który nie miał już prawa trafić do drugiej osoby. | Zapis żąda jednokrotnego poświadczenia związanego z aktywnym urządzeniem. Telefon sprawdza jeszcze raz ważność przed pomiarem i wysyłką. |
| Średni | Pierwszy pomiar czekał na rejestrację FCM. Powrót z tła mógł ponownie poprosić drugi telefon o pozycję, gdy mapa pozostawała otwarta. | Pierwszy pomiar uruchamia się niezależnie od FCM. Mapa automatycznie prosi raz na otwarcie i udostępnia ręczne odświeżenie. |
| Średni | Ekrany poza mapą utrzymywały nasłuch drugiej osoby i zegar. Odmowa Firestore po wygaśnięciu mogła wywołać kolejne próby. | Nasłuch pozycji partnera i zegar wieku działają przy otwartej mapie na pierwszym planie. Wygasający punkt uruchamia pojedynczy zegar. Po odmowie nasłuch wraca przy następnym otwarciu, sygnale zmiany, połączeniu lub ręcznym odświeżeniu. |
| Średni | Widżety mogły powtarzać odczyty i generować mapę po wielu sygnałach. Odświeżanie zależało też od cyklu pracy systemu. | Widżet odczytuje ostatni zapis przez osobne poświadczenie i ogranicza powtórki. Odświeżenie widżetu nie zleca telefonowi pary kolejnego pomiaru. |

Implementacja obejmuje [serwer](../functions/src/duoLocation.ts), [reguły odczytu](../firestore.rules), [stan i wygaszanie mapy](../composables/useDuoLocation.ts), [obsługę żądań w aplikacji](../plugins/duo-location.client.ts) oraz [odczyt widżetu](../functions/src/widgetAccess.ts).

## Pomiary i odświeżanie widżetów

Serwer dopuszcza do sześciu przekazanych do dostarczenia próśb o pomiar na sesję, z co najmniej dwiema minutami odstępu. Pierwszy pomiar po włączeniu zgody ma własne poświadczenie. Przez pierwsze 40 sekund serwer wstrzymuje dodatkowe prośby, aby otwarcie mapy przez drugą osobę nie dublowało pomiaru startowego. Android najpierw sprawdza niedawny odczyt i korzysta z trybu zrównoważonego. Ma do 20 sekund na znalezienie pozycji, w tym do 10 sekund na jedną próbę o wysokiej dokładności. iOS korzysta z jednorazowego `requestLocation`, preferuje dokładność około 100 m i ogranicza obsługę pojedynczej prośby do 24 sekund. Pomiar i wysyłka kończą się najpóźniej w terminie zgody. [Android — praca lokalizacji a bateria](https://developer.android.com/develop/sensors-and-location/location/battery/scenarios?hl=en).

| Platforma | Skąd widżet pobiera pozycję | Wygaszenie na urządzeniu |
|---|---|---|
| Android | API widżetu po sygnale zmiany lub w pracy okresowej z dostępem do sieci, ustawionej co 30 minut tylko przy dodanym widżecie. | Alarm lokalny z terminem od serwera. Opóźnione wykonanie zależy od systemu, a każde nowe renderowanie odrzuca wygasły zapis. |
| iOS | API widżetu podczas odświeżenia WidgetKit po sygnale zmiany lub z zaplanowaną kolejną próbą po godzinie przy aktywnym połączeniu konta. | Osobny wpis osi czasu bez punktu po terminie od serwera. WidgetKit ustala moment wykonania aktualizacji. |

## Granice systemu

Od wersji z tą zmianą użytkownicy ponownie włączają udostępnianie. Stary grant bez terminu sesji jest nieważny. Widżet pokazuje moment pomiaru, a jego odświeżanie zależy od WidgetKit albo WorkManager. Przy braku sieci druga osoba może widzieć jeszcze ostatni punkt do upływu jego terminu. Zatrzymanie działa od razu na telefonie, a odwołanie na serwerze może nastąpić po odzyskaniu połączenia.

Android może odłożyć ciche wiadomości w Doze. Apple ogranicza dostarczanie Location Push i odświeżanie WidgetKit. Wiadomość przyjęta przez usługę push oznacza przekazanie do doręczenia. Świeży punkt potwierdza dopiero zapis na serwerze. [Priorytety FCM](https://firebase.google.com/docs/cloud-messaging/android-message-priority) · [Apple Location Push](https://developer.apple.com/documentation/corelocation/creating-a-location-push-service-extension) · [Odświeżanie WidgetKit](https://developer.apple.com/documentation/widgetkit/keeping-a-widget-up-to-date/).

## Wyniki weryfikacji

- 26 testów backendu i widżetu przeszło, w tym integracja z emulatorami Auth i Firestore. Testy obejmują wygaśnięcie, odwołanie, poprzednią sesję, dostęp osoby z pary i odrzucenie obcych odczytów. Wysyłka push w testach backendu korzysta z atrap.
- Dwa testy frontendowe potwierdziły obsługę znaczników czasu i usunięcie punktu dokładnie w chwili wygaśnięcia. Build Nuxt i kompilacja Functions przeszły.
- Android skompilował aplikację oraz APK testowy. Trzy testy jednostkowe i trzy testy instrumentacyjne na emulatorze Androida przeszły. Testy instrumentacyjne obejmowały wygaśnięcie zgody oraz sytuacje, w których opóźniony odczyt widżetu próbował przywrócić odwołaną pozycję.
- Sprawdzono składnię zmienionych plików Swift, konfigurację rozszerzenia Location Push i wpisy projektu Xcode. Podpisany build iOS, dostarczanie push przy zablokowanym ekranie oraz pomiary baterii na fizycznych telefonach pozostają do potwierdzenia. Zmiany są w repozytorium roboczym i czekają na wydanie.

## Weryfikacja wydania

Na dwóch sparowanych telefonach użyj podpisanego builda. Sprawdź pierwszy pomiar, prośbę z telefonu z otwartą mapą i odpowiedź przy zablokowanym ekranie. Powtórz po utracie sieci, odebraniu uprawnień, wylogowaniu i wygaśnięciu zgody. Porównaj stan mapy i obu widżetów po cofnięciu zgody i rozpoczęciu następnej. Sprawdź, czy oba telefony kończą pracę z lokalizacją po wygaśnięciu. Zmierz GPS, wybudzenia i ruch przez co najmniej godzinę w spoczynku oraz podczas przejazdu, z aktywną zgodą i bez niej. W trybie ograniczonym oraz po wymuszonym zatrzymaniu system może nie dostarczyć żądania.
