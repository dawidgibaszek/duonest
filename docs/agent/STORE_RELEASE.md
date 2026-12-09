---
title: Wydanie w App Store i Google Play
tags:
  - duonest
  - release
---

# Wydanie w App Store i Google Play

## Dane do weryfikacji

Sprawdź, czy produkcyjne strony `https://duonestapp.pl/polityka-prywatnosci` oraz `https://duonestapp.pl/pomoc` są dostępne bez logowania. W Play Console wprowadź `https://duonestapp.pl/pomoc#usun-konto` jako adres składania żądań usunięcia konta. Sprawdź obsługę zgłoszenia i potwierdzania tożsamości przed usunięciem konta na prośbę wysłaną e-mailem.

Przygotuj dla recenzentów dwa zweryfikowane konta testowe połączone w jedno Gniazdko. Uzupełnij je przykładowymi danymi. Dodaj osobny kod do sprawdzenia parowania, jeżeli chcesz pokazać tę ścieżkę. Dane logowania wprowadź w App Review Information oraz App Access. Podaj ścieżki do raportów, blokowania, ustawień prywatności, usunięcia konta, mapy, historii podróży i widżetów dostępnych na danej platformie. Konta recenzentów muszą działać przez cały okres weryfikacji. [Apple App Review](https://developer.apple.com/help/app-review/before-submitting-for-review/complete-review/) · [Google Play App Access](https://support.google.com/googleplay/android-developer/answer/15748846)

Wypełnij deklaracje prywatności obu sklepów na podstawie zachowania podpisanego wydania i dołączonych bibliotek. Uwzględnij m.in. konto, zdjęcia profilowe, treści i aktywności w parze, wpisy skarbonki, zgłoszenia, identyfikatory instalacji, lokalizację, analitykę i diagnostykę. Uzupełnij zrzuty z rzeczywistej aplikacji, kontakt i status DSA zgodnie ze sposobem prowadzenia projektu.

## Google Play

1. Zwiększ `versionCode`, gdy planujesz przesłać kolejne wydanie. Musi być większy od numerów wcześniej przesłanych do Google Play i od wersji APK, które wydanie ze sklepu ma aktualizować. Zobacz [[ANDROID_RELEASE]].
2. Przed pierwszym przesłaniem AAB skonfiguruj Play App Signing. Aby aktualizować obecne instalacje APK, użyj zgodnego klucza podpisywania aplikacji. Jeśli wybierasz istniejący klucz APK, import do Play wykonaj poza workflow w autoryzowanym procesie opisanym przez Google. W Firebase i konfiguracji używanych usług Google zarejestruj certyfikat **podpisywania aplikacji przez Google Play**. Na urządzeniu przetestuj aktualizację z APK, logowanie Google, powiadomienia, Maps i App Check.
3. Utwórz środowisko GitHub Actions `android-play` dla `main`. Dodaj `DUONEST_PLAY_UPLOAD_KEY_BASE64` z zawartością magazynu PKCS#12 zakodowaną w Base64 oraz `DUONEST_PLAY_UPLOAD_KEY_PASSWORD`. Ustaw zmienne `DUONEST_PLAY_UPLOAD_KEY_ALIAS` i `DUONEST_PLAY_UPLOAD_CERT_SHA256`. Odcisk wpisz małymi literami bez dwukropków. Użyj klucza przesyłania Google Play. Zadanie kompilacji odczytuje też istniejący `DUONEST_ANDROID_MAPS_API_KEY` z zakresu repozytorium.
4. Uruchom ręcznie **Android Google Play AAB** na `main`. Pobierz `duonest-play-signed`. Workflow buduje paczkę ze standardowym manifestem Androida, sprawdza sumę paczki wejściowej i podpisuje ją kluczem przesyłania. Prześlij artefakt z zatwierdzonego uruchomienia do Play Console. Sprawdź raport jakości, zgodność stron pamięci 16 KB i instalację paczki dostarczonej przez Play. [Play App Signing](https://support.google.com/googleplay/android-developer/answer/9842756) · [16 KB](https://developer.android.com/guide/practices/page-sizes)
5. Sprawdź w manifeście AAB uprawnienia `ACCESS_BACKGROUND_LOCATION`, `FOREGROUND_SERVICE_LOCATION` i usługę `DuoHistoryService` typu `location`. W **App content** uzupełnij obie deklaracje według materiałów poniżej. [Lokalizacja w tle](https://support.google.com/googleplay/android-developer/answer/9799150) · [Usługi pierwszoplanowe](https://support.google.com/googleplay/android-developer/answer/13392821)
6. Wypełnij klasyfikację wiekową, Data safety, deklaracje reklam, funkcji zdrowotnych i finansowych. Dla nowego konta osobistego uwzględnij weryfikację urządzenia oraz test zamknięty z co najmniej 12 testerami, którzy uczestniczą nieprzerwanie przez 14 dni. [Data safety](https://support.google.com/googleplay/android-developer/answer/10787469) · [Test osobistego konta](https://support.google.com/googleplay/android-developer/answer/14151465)

### Lokalizacja w tle w Play Console

**Opis sklepu.** Dodaj poniższy akapit blisko początku pełnego opisu i dołącz zrzut rzeczywistej mapy z danymi demonstracyjnymi.

> DuoNest to prywatna przestrzeń dla dwojga ze wspólną mapą. Możecie sprawdzić swoją pozycję także wtedy, gdy druga osoba nie korzysta z aplikacji. Po włączeniu wybranej funkcji i udzieleniu wymaganych uprawnień DuoNest pobiera lokalizację w tle, aby odświeżać pozycję na mapie i w widżecie oraz zapisywać historię podróży. Udostępnianie pozycji i zapisywanie trasy można wyłączyć osobno.

**Deklaracja dostępu.** Wskaż jedną funkcję do oceny, czyli odświeżanie pozycji udostępnionej na wspólnej mapie.

> DuoNest lets two people coordinate using a private shared map. After one person enables location sharing and grants background location access, the other person in the same pair can request an updated position from the map while the sharing phone is locked or DuoNest is not in use. Foreground-only access would require the sharing person to reopen DuoNest for each fresh update. The sharing person can stop sharing at any time from the map settings.

**Nagranie deklarowanej funkcji.** Użyj dwóch sparowanych kont demonstracyjnych na Androidzie. W ok. 30 sekund pokaż na pierwszym urządzeniu **Gniazdko → Lokalizacja → Ustawienia → Włącz udostępnianie**, komunikat DuoNest, systemową zgodę na lokalizację i wybór **Uprawnienia → Lokalizacja → Zezwalaj cały czas**. Zablokuj pierwszy telefon lub przejdź na jego ekran główny. Na drugim otwórz wspólną mapę, odśwież pozycję pierwszego urządzenia i pokaż nowy czas odczytu. Do deklaracji dodaj link dostępny dla recenzenta. Gdy stan oczekiwania lub ograniczenie ponownego odczytu utrudnia nagranie, przygotuj konta i urządzenia przed rozpoczęciem.

**Deklaracja usługi pierwszoplanowej typu `location`.** Opisz rejestrowanie historii podróży uruchamiane przez użytkownika podczas korzystania z aplikacji.

> The user starts recording from Location → Travel History. The location foreground service records the route while the app is in the background or the screen is off. A visible notification shows that a trip is being recorded. Returning to the app and tapping Stop recording ends the service.

W osobnym nagraniu pokaż uruchomienie historii, komunikat o dostępie, wymagane zgody, powiadomienie podczas działania w tle i zatrzymanie rejestrowania. W **Data safety** rozlicz przybliżoną i dokładną lokalizację zgodnie z żądanymi uprawnieniami i faktycznym przesyłaniem odczytów. Uwzględnij, że obie funkcje są dobrowolne, a pozycja lub trasa może być udostępniana drugiej osobie po wyborze użytkownika. Zweryfikuj klasyfikację udostępniania według definicji Google. [Lokalizacja w tle](https://support.google.com/googleplay/android-developer/answer/9799150) · [Usługi pierwszoplanowe](https://support.google.com/googleplay/android-developer/answer/13392821) · [Data safety](https://support.google.com/googleplay/android-developer/answer/10787469)

Na czystej instalacji sprawdź odrzucenie komunikatu, odmowę zgody systemowej, dostęp tylko podczas używania aplikacji, pełny dostęp, odebranie uprawnienia w trakcie udostępniania oraz zatrzymanie obu funkcji. Sprawdź, czy po rozłączeniu pary drugie konto traci dostęp do nowych odczytów.

## App Store

1. Zarchiwizuj aplikację w Xcode 26 lub nowszym, używając SDK iOS 26 lub nowszego, i sprawdź raport prywatności archiwum. Manifest aplikacji opisuje dane zbierane przez funkcje DuoNest. Raport archiwum uwzględnia też deklaracje dołączonych bibliotek. [Minimum SDK](https://developer.apple.com/support/upcoming-requirements/) · [Manifest prywatności](https://developer.apple.com/documentation/bundleresources/describing-data-use-in-privacy-manifests) · [App Privacy](https://developer.apple.com/app-store/app-privacy-details/)
2. W podpisanym wydaniu sprawdź Sign in with Apple z ukrytym e-mailem, usunięcie konta z odwołaniem dostępu Apple, uprawnienia lokalizacji, APNs, App Check i widżety. Zobacz [[ios-location-widget]].
3. Podaj URL polityki prywatności i pomocy. W ankiecie wiekowej uwzględnij **Shared Location** i treści użytkowników. [Klasyfikacja wieku](https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions/)
4. Gdy karta aplikacji w App Store jest dostępna, wpisz jej adres z numerycznym ID jako Remote Config `ios_update_url`. TestFlight może otrzymać własny adres przez osobny warunek konfiguracji. Gdy brakuje poprawnego adresu, ekran aktualizacji kieruje na stronę DuoNest i pokazuje kontakt do pomocy. Podnieś minimalną wersję lub build dopiero po sprawdzeniu dostępności pobrania docelowego wydania.
