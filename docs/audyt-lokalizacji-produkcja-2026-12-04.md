---
title: Audyt lokalizacji na produkcji 2026-12-04
date: 2026-12-04
source_commit: 2db2760
tags:
  - lokalizacja
  - audyt
---

# Audyt lokalizacji na produkcji

Zgłoszenie obejmuje nieudane próby odczytu lokalizacji partnera na iOS i Androidzie 3–4 grudnia 2026, przy zablokowanym telefonie udostępniającym. Przybliżona wersja to ostatnie albo poprzednie wydanie. Brak dokładnej godziny i numeru kompilacji uniemożliwia przypisanie konkretnego żądania do próby. To aktualizacja wcześniejszego [[audyt-udostepniania-lokalizacji]]. Architekturę wydania opisuje [[ios-location-widget]].

## Produkcja

- Domena produkcyjna odpowiadała, a preflight tras lokalizacji dla standardowych originów iOS i Androida zwrócił HTTP 204 z odpowiednimi nagłówkami CORS. Funkcja `api` była aktywna. Cloud Logging obejmował tylko ścieżki, statusy HTTP, dzień i rewizję. Nie odczytywano dokumentów par ani współrzędnych.
- W widocznym oknie 3 grudnia i początku 4 grudnia czasu polskiego metadane zawierały 20 żądań `/session`, 5 `/request` i 2 `/update`, wszystkie z HTTP 200 w rewizjach `api-00076-pur` i `api-00077-kew`. To osobne, zagregowane liczniki. Samo 200 może oznaczać odpowiedź bez wysyłki lub zapisu, więc nie da się z tych liczb wyliczyć skuteczności dostarczenia. Historyczne 77 odpowiedzi 404 na `/request` kończyło się 1 grudnia i dotyczyło wcześniejszych rewizji.
- Publiczny plik Android miał wersję 1.0.4, build 5. Zawierał obsługę żądania lokalizacji, właściwy identyfikator aplikacji Firebase i uprawnienie do lokalizacji w tle. SHA-256 podpisu odpowiada certyfikatowi zarejestrowanemu w Firebase. Oddzielnej oceny konkretnego werdyktu Play Integrity wymagałoby urządzenie z tym buildem. Podpisanego buildu iOS z testu nie zweryfikowano. [Publiczny APK](https://duonestapp.pl/downloads/DuoNest-1.0.4-5.apk)

## Ustalenia

| Priorytet | Ustalenie | Dowód i wpływ |
|---|---|---|
| P1 | Obsługa żądania na zablokowanym Androidzie ma krótki czas i zależy od trybu oszczędzania systemu | Backend wysyła FCM z priorytetem `normal` i daje 90 s na całą ścieżkę. Worker może użyć trybu przyspieszonego tylko dla wiadomości otrzymanych z wysokim priorytetem. Android 11+ wymaga osobnego przyznania zgody na pracę w tle w ustawieniach. To potwierdzone ograniczenia ścieżki, bez potwierdzenia stanu konkretnego telefonu. [Backend](../functions/src/duoLocation.ts#L149) · [Android](../android/app/src/main/java/com/belka/duonest/DuoLocationWorker.java#L131) · [FCM](https://firebase.google.com/docs/cloud-messaging/android-message-priority) · [Uprawnienia Androida](https://developer.android.com/develop/sensors-and-location/location/permissions/background) |
| P1 | iOS cicho przechodzi na mniej przewidywalny transport w tle | Rejestracja Location Push ignoruje szczegóły błędu Core Location. Jeśli APNs nie przyjmie Location Push, backend próbuje zwykłego cichego push. Rozszerzenie ignoruje status HTTP zapisu. Projekt hosta deklaruje entitlement, lecz faktyczny profil podpisanego wydania i ścieżkę APNs trzeba potwierdzić na urządzeniu. [Rejestracja](../ios/App/App/DuoLocationPlugin.swift#L139) · [Wysyłka](../functions/src/duoLocation.ts#L153) · [Rozszerzenie](../ios/App/DuoLocationPush/LocationPushService.swift#L58) · [Entitlement Apple](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.location.push.md) |
| P1 | Obie platformy mogą pokazać aktywne udostępnianie bez pierwszego zapisanego punktu | iOS ignoruje wynik zleconego pierwszego pomiaru. Android potwierdza zlecenie WorkManagerowi, a worker kończy pracę także przy braku pozycji lub odrzuceniu zapisu. UI po powrocie z wtyczki uznaje zgodę za aktywną. Wznowienie nie zleca nowego pierwszego pomiaru. Dodatkowo brak tokenu FCM potrafi zatrzymać proces jeszcze przed utworzeniem sesji. [Klient](../composables/useDuoLocation.ts#L314) · [iOS](../ios/App/App/DuoLocationPlugin.swift#L130) · [Android](../android/app/src/main/java/com/belka/duonest/DuoLocationWorker.java#L189) |
| P2 | Backend potwierdza przyjęcie bez zapisania nowego odczytu albo blokuje ponowienie po nieudanej wysyłce | Lokalna próba z atrapą FCM potwierdziła `unavailable` i natychmiast potem `cooldown` mimo braku wysyłki. Druga próba potwierdziła `success: true` i niezmieniony punkt przy odczycie o tym samym czasie. Mapa czeka na nowszy timestamp. [Wysyłka i cooldown](../functions/src/duoLocation.ts#L145) · [Przyjęcie punktu](../functions/src/duoLocation.ts#L244) · [Mapa](../plugins/duo-location.client.ts#L30) |
| P2 | Brak odróżnienia błędu odczytu od braku udostępnionej pozycji | Warstwa Firestore odrzuca odpowiedzi z cache, a błąd subskrypcji na produkcji nie trafia do interfejsu jako osobny stan. Zniknięcie punktu może oznaczać odmowę odczytu, wygaśnięcie lub brak pomiaru. [Bridge](../composables/useFirebaseBridge.ts#L738) · [Nasłuch](../composables/useDuoLocation.ts#L373) |
| P2 | Ponowne włączenie może usunąć ostatni poprawny punkt | Akcja `start` zastępuje sesję i usuwa wcześniejszy punkt, zanim system telefonu potwierdzi uprawnienie i pomiar. Nieudana próba konfiguracji może więc zmienić widoczny stary punkt w pustą mapę. Cofnięcie zgody musi nadal usuwać punkt. [Utworzenie sesji](../functions/src/duoLocation.ts#L87) · [Kolejność klienta](../composables/useDuoLocation.ts#L319) |

## Weryfikacja i kolejność napraw

Build Functions i 13 testów lokalizacji oraz widgetów przeszły. Testy jednostkowe używają atrap usług. Niezależne próby na Firestore Emulator z aktualnymi regułami i danymi syntetycznymi potwierdziły pierwszy zapis dla obu platform i odczyt przez partnera. Sprawdzono także odbiór przez subskrypcję Web SDK i zniknięcie punktu po cofnięciu zgody. Próby omijają natywny GPS, App Check i rzeczywiste powiadomienia na zablokowany telefon. Produkcyjnych pushy nie wysyłano w ramach audytu.

1. Najpierw oddzielić przyznanie zgody od potwierdzenia pierwszego zapisu. W otwartej aplikacji obsłużyć brak pomiaru, odrzucenie zapisu i ponowienie. Przejść test rzeczywistego odczytu na drugim urządzeniu.
2. Dodać krótki diagnostyczny identyfikator próby oraz ograniczone kody etapów: sesja, przyjęcie push, pomiar, HTTP zapisu, zapis/odrzucenie i odczyt. W logach pomijać lokalizację, adres, identyfikatory kont i tokeny.
3. Rozdzielić test pierwszego odczytu i odświeżenia po zablokowaniu. Dla iOS sprawdzić podpisany build, rejestrację Location Push i dostarczenie do rozszerzenia. Dla Androida sprawdzić zgodę na tło oraz przypadki zablokowanego ekranu i Doze. Wynik UI ma odróżniać świeży punkt, poprzedni punkt i brak odpowiedzi.
4. Usunąć cooldown po rzeczywiście nieudanej wysyłce w sposób odporny na równoległe próby. Rozróżnić zapis od pominiętego punktu w ramach tego samego kontraktu i zachować ochronę przed powtórnym użyciem poświadczenia.

## Poprawki gotowe do weryfikacji na urządzeniach

- Sesja natywna pozwala wykonać pierwszy zapis przed rejestracją FCM. Odbiór żądań w tle zaczyna być dostępny po rejestracji odpowiedniego transportu. Mapa i ustawienia pokazują stan oczekiwania na pierwszy udostępniony punkt oraz umożliwiają ręczne ponowienie na tej samej instalacji. Odmowa systemowego uprawnienia, jeśli telefon już ją zgłasza, zatrzymuje nową sesję przed zmianą stanu na serwerze.
- Backend usuwa blokadę po nieudanym dostarczeniu tylko wtedy, gdy dotyczy ona nadal tego samego żądania. Dodatkowy wynik `saved` lub `skipped` opisuje zapis, a udany zapis zużywa jednorazowe poświadczenie. Logi serwera podają etap i kategorię wyniku. Kod iOS ogranicza czas rejestracji Location Push i ponawia przejściowy błąd pierwszego pomiaru. Worker Androida ma ograniczone ponowienie, dodatkowych dostawców pierwszego pomiaru i zastępuje starsze zadanie po wydaniu nowego poświadczenia.
- Build Nuxt, build Functions i 18 testów backendowych przeszły. Na Firestore Emulator potwierdzono sesję bez FCM, publikację i odczyt przez drugą osobę. Android przeszedł `assembleDebug` i dwa testy workera. Sprawdzenie iOS wymaga Xcode oraz podpisanego wydania. Próby na zablokowanych telefonach nadal wymagają odebrania prawdziwych powiadomień.
