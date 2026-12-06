---
title: Lokalizacja partnerów na żądanie
tags:
  - duonest
  - architecture
  - location
---

# Lokalizacja partnerów na żądanie

Widżet korzysta z ostatniej dostępnej pozycji i odczytów na żądanie. Po zmianie protokołu właściciel pozycji ponownie włącza udostępnianie. [[lokalizacja-e2ee|Lokalizacja]] opisuje przepływ i przełączenie.

Udostępnianie jest domyślnie wyłączone. Każda osoba osobno włącza zgodę dla swojej
pary. Wybrany telefon wykonuje pojedynczy pomiar po włączeniu, a następnie na
autoryzowaną prośbę. Zgoda działa do momentu wyłączenia, rozłączenia pary lub
wylogowania na telefonie, który ją włączył. Uprawnienie „Zawsze” na iOS i
„Zezwalaj cały czas” na Androidzie pozwala odpowiadać także w tle. Dotychczasowe
sesje godzinne zachowują swój termin i wymagają osobnego włączenia nowej zgody.

## Mapa, widżety i pomiar

| Źródło | Zachowanie |
| --- | --- |
| Przycisk odświeżania | Inicjuje próbę pojedynczego pomiaru. Gdy prośba trwa, obie osoby korzystają z wyniku tego samego pomiaru. Serwer ogranicza częstotliwość żądań. |
| Karta lokalizacji w Gniazdku | Gdy karta jest włączona i aplikacja wyświetla Gniazdko na pierwszym planie, nasłuchuje ostatniego ważnego odczytu drugiej osoby w Firestore. Wiek odczytu aktualizuje co minutę. Automatyczne prośby o pomiar uruchamia otwarta mapa. |
| Otwarta mapa | Nasłuchuje ostatniego odczytu i stanu żądania w Firestore. Próbuje odświeżyć przy wejściu i sprawdza aktualność co minutę, gdy mapa jest aktywna. Korzysta z odczytu młodszego niż pięć minut. |
| Zainstalowany widżet | Odczyt z `refresh=1` odnawia subskrypcję instalacji. Odczyty świeższe niż około 15 minut są współdzielone przez widżety. Android planuje zadanie w WorkManager, iOS prosi WidgetKit o kolejną linię czasu po około 15 minutach. |
| Harmonogram Firebase | `pollPartnerLocationWidgets` co minutę pobiera subskrypcje, dla których wypada termin. Każda rezerwuje kolejną próbę za około 15 minut. Firestore deduplikuje prośby z harmonogramu, mapy i urządzeń. |

Serwer dopuszcza do sześciu prób dla jednej osoby w ruchomym oknie godziny, w
tym maksymalnie cztery automatyczne. Odstęp między próbami wynosi domyślnie
dwie minuty. Zmienna Functions `DUO_LOCATION_REQUEST_COOLDOWN_SECONDS` przyjmuje
wartości od 60 do 300 sekund. Subskrypcje widżetów współdzielą limit dla
urządzenia partnera.

Mapa i widżety wyświetlają rzeczywisty czas pomiaru. Dystans wymaga aktualnej
zgody i odczytów obu urządzeń z ostatnich 15 minut. Nieudana próba pozostawia
ostatni punkt pod warunkiem aktywnej zgody. Widżet ogranicza lokalną ważność
odczytu do godziny od autoryzowanego odczytu z serwera. Ponowne pobranie
serwerowej kopii utrzymuje pierwotny czas pomiaru.

Żądanie z widżetu oznacza krótką próbę. Telefon może wykorzystać systemową
pozycję młodszą niż minuta. Gdy jej brakuje, aktywne ustalanie położenia
otrzymuje do 8 sekund. Android kończy próbę na dostawcach o zrównoważonym koszcie
energetycznym i po problemie z wysyłką czeka na kolejne zaplanowane odświeżenie.
Przy żądaniu z widżetu serwer może przyjąć pomiar wykonany przed wysłaniem
prośby. Odczyt w chwili zapisu może mieć najwyżej dwie minuty.

Widżet ekranu głównego i tekstowy widżet blokady korzystają z tej samej sesji
i subskrypcji. Podgląd mapy powstaje na potrzeby widżetu ekranu głównego.
Android wykrywa usunięcie ostatniego widżetu lokalizacji. Na iOS aplikacja sprawdza
konfiguracje WidgetKit, gdy system pozwoli jej działać. Subskrypcja wygasa po
24 godzinach bez potwierdzenia z widżetu. Wylogowanie usuwa sesję widżetu i cache
na instalacji. Po wylogowaniu bez sieci DuoNest ponawia odwołanie po odzyskaniu
połączenia lub przy następnym uruchomieniu, także po wygaśnięciu logowania.
Rozłączenie pary i odwołanie zgody po
stronie serwera blokują odczyt oraz nowe pomiary. Widżet usuwa kopię podczas
najbliższej udanej synchronizacji lub po upływie lokalnej ważności.

## Mechanizmy systemowe

- **iOS.** Aplikacja rejestruje token LPSE przez `startMonitoringLocationPushes`.
  Firebase wysyła żądanie bezpośrednio do APNs z typem `location` i tematem
  `com.belka.duonest.location-query`. Rozszerzenie sprawdza zgodę i wykonuje
  pojedynczy pomiar przez Core Location. Zwykła cicha wiadomość jest ścieżką
  pomocniczą. Na iOS 26+ WidgetKit może odebrać własne powiadomienie o zmianie.
  System limituje budżety Location Push i WidgetKit. [Apple Location Push](https://developer.apple.com/documentation/corelocation/creating-a-location-push-service-extension) · [WidgetKit](https://developer.apple.com/documentation/widgetkit/keeping-a-widget-up-to-date).
- **Android.** FCM o normalnym priorytecie uruchamia ograniczone czasowo zadanie
  WorkManager. Zadanie używa Fused Location Provider i może wykonać pojedynczą
  próbę dostępnym dostawcą systemowym. Doze, App Standby, oszczędzanie energii
  i ustawienia producenta mogą opóźnić FCM, pracę WorkManager i dostęp do
  lokalizacji. Wersja przybliżona podlega ustawieniom telefonu.
  [Uprawnienia Androida](https://developer.android.com/develop/sensors-and-location/location/background) · [WorkManager](https://developer.android.com/develop/background-work/background-tasks/persistent/getting-started/define-work) · [Priorytety FCM](https://firebase.google.com/docs/cloud-messaging/android/message-priority).

Interwał 15 minut dotyczy prób. System może opóźnić odbiór lub wykonanie zadania
oraz odświeżenie ekranu widżetu. Brak wyniku może wynikać z zasad systemowych,
force stop, restartu przed pierwszym odblokowaniem, braku sieci, wyłączonych
usług lokalizacyjnych lub ograniczeń uprawnień.

## Prywatność i autoryzacja

Push przenosi identyfikator żądania oraz termin. Telefon potwierdza
żądanie przez HTTPS za pomocą sekretu instalacji i dostaje krótkotrwałe,
jednorazowe poświadczenie wyniku. Serwer weryfikuje aktywną relację i zgodę
przy wysyłaniu, potwierdzaniu, zapisie i odczycie. Katalog lokalizacji
przechowuje po jednym nadpisywanym odczycie na osobę. Status żądania jest osobnym
dokumentem bez współrzędnych. Identyfikatory urządzenia i sekrety nie pojawiają
się w publicznej odpowiedzi widżetu.

Komunikacja korzysta z TLS, a Firestore szyfruje zapisane dane. Obecny serwer
odczytuje współrzędne, żeby sprawdzić wynik i obliczyć dystans dla widżetu.
Szyfrowanie end-to-end wymaga wymiany i weryfikacji kluczy między partnerami,
usuwania kluczy po rozłączeniu oraz obliczania dystansu i podglądu mapy lokalnie
na każdej uprawnionej instalacji. Należy uwzględnić odzyskiwanie dostępu dla
nowego telefonu i udostępnianie klucza rozszerzeniom bez użycia tokena konta.
Geokodowanie i wyświetlanie mapy podlegają zasadom dostawcy systemowego.

## Konfiguracja wydania

1. W Apple Developer włącz Location Push Service Extension na identyfikatorze
   hosta, Push Notifications oraz współdzieloną grupę aplikacji
   `group.com.belka.duonest`. Sprawdź uprawnienie
   `com.apple.developer.location.push` w podpisanym profilu hosta, identyfikator
   i profil targetu DuoLocationPush oraz uprawnienia współdzielonego
   pęku kluczy. Sprawdź, czy klucze APNs używane przez Functions mają dostęp
   do tematu `.location-query` w środowisku testowym i produkcyjnym.
2. W projekcie Firebase skonfiguruj istniejące sekrety `APNS_KEY_PRODUCTION`
   i `APNS_KEY_SANDBOX` dla API, harmonogramu i triggerów. Cloud Scheduler
   wymaga aktywnej usługi Scheduler, Pub/Sub i rozliczeń. Uprawnienia konta
   uruchomieniowego obejmują autoryzowane odczyty Auth, Firestore i wysyłkę FCM.
   Wdróż powiązane reguły Firestore oraz funkcje przed wydaniem nowych klientów.
3. Na Androidzie wymagane jest tło zadeklarowane przez
   `ACCESS_BACKGROUND_LOCATION`. Użytkownik zezwala na nie osobno w systemie.
   Publikacja przez Google Play może wymagać deklaracji użycia lokalizacji
   w tle, widocznego ujawnienia w aplikacji i akceptacji sklepu.

## Weryfikacja na telefonach

Na testowej parze zainstaluj podpisane wersje. Wykonaj te przypadki dla wszystkich
kierunków (iOS → iOS, Android → Android, iOS → Android, Android → iOS).

| Scenariusz | Oczekiwanie |
| --- | --- |
| Otwarte DuoNest, tło, minimalizacja, blokada i wyłączony ekran | Przycisk inicjuje próbę. Gdy system dostarczy żądanie, nowy czas pomiaru i marker pojawiają się bez ponownego otwierania mapy. |
| Zabity proces, force stop, restart, tryb oszczędzania i utrata sieci | Zanotuj realne dostarczenie żądania, czas i ograniczenia telefonu. Po upływie terminu UI pokazuje brak odpowiedzi i zachowuje ostatni odczyt pod aktywną zgodą. |
| Jednostronna zgoda, wyłączenie w trakcie, wylogowanie i rozłączenie | Działa tylko autoryzowany kierunek. Wynik trwającej cofniętej prośby jest odrzucany. Widżet czyści punkt przy synchronizacji i po upływie ważności offline. |
| Kilka widżetów, mapa i szybkie klikanie | Jedno żądanie aktywuje jeden pomiar. Nieuprawnione, spóźnione i powtórzone wyniki nie zmieniają punktu. |
| Usunięcie i ponowne dodanie widżetu | Usunięcie przerywa próby po synchronizacji lub wygaśnięciu. Ponowne dodanie tworzy aktywną subskrypcję. |
| Lokalizacja przybliżona, wyłączony GPS i odebrane uprawnienia | System respektuje przybliżoną zgodę i rozróżnia przypadki, gdy urządzenie jest w stanie je zgłosić. |

Porównaj co najmniej dobę z widżetem i dobę bez widżetu, używając iOS Energy
Diagnostics oraz Android Battery Historian lub Perfetto. Zanotuj liczbę
pomiarów, ich czas, wybudzenia i zużycie energii na tych samych urządzeniach.
Sprawdź podpisany build, poświadczenia APNs oraz testy platformowe osobno.

Zestawy lokalne opisuje [[DEVELOPMENT]]. Testy Firestore i Auth w projekcie
demonstracyjnym obejmują `duoLocation.cjs`, `duoLocationFirestore.cjs`
i `widgetLocation.cjs`. Transport push w tych testach zastępuje kontrolowana
atrapa. Android ma testy WorkManager, kolejności odczytów i wygaszania cache.
