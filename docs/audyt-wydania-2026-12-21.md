---
title: Audyt bezpieczeństwa i logiki DuoNest przed wydaniem
date: 2026-12-21
tags:
  - duonest
  - security
  - testing
---

# Audyt bezpieczeństwa i logiki DuoNest przed wydaniem

> [!warning] Decyzja o wydaniu
> Wstrzymać publikację do kontroli urządzeń i konfiguracji środowiska docelowego opisanej poniżej. Audyt dotyczy lokalnej wersji roboczej opartej na `525ed54`, łącznie z nowymi zakupami i przypomnieniami. Nie obejmuje regulaminów sklepów.

## Metoda i zakres

Przegląd kodu objął klienta Nuxt, mosty do Firebase, reguły Firestore, RTDB i Storage, obsługę API, wybrane ścieżki natywne i synchronizację w tle. Dla każdej zmiany sprawdzano kto inicjuje operację, z jakim kontem i parą jest związana, co zapisuje i jak reaguje na ponowienie. Testy korzystały z lokalnych emulatorów i syntetycznych profili. Nie wykonano migracji, wdrożeń ani prób na danych użytkowników. Punkt odniesienia stanowią [[SYSTEM_MAP]], [[SECURITY]], [[DATABASE]] i [[DATA_FLOWS]].

## Ustalenia i poprawki

| Priorytet | Skutek dla użytkownika | Wprowadzona zmiana i dowód |
| --- | --- | --- |
| Wysoki | Przerwanie rozłączania po unieważnieniu kanału RTDB mogło rozłączyć parę bez zapisu żądanej blokady. | [Operacje konta](../functions/src/duoAccount.ts) zapisują blokadę po weryfikacji obu członków, przed rozłączeniem. Ponowienie jest związane z pierwotną parą. [Test przerwania i próby ponownego połączenia](../functions/tests/communityModeration.cjs). |
| Wysoki | Równoległe inicjowanie konta i odtwarzanie sesji mogło zastąpić prawidłowe członkostwo wynikiem wcześniejszego wyboru profilu. | Wybór profilu i zapis członkostwa odbywają się w jednej transakcji. [Test późnego utworzenia profilu](../functions/tests/pairingResilience.cjs) sprawdza istniejący profil o identyfikatorze innym niż UID. |
| Wysoki | Lokalna kopia danych sesji i kolejki poprzedniej pary mogła pozostać na urządzeniu. | [Klient sesji](../composables/duo/useAuthSession.ts) usuwa stare kopie i przerywa operacje po zmianie konta. [Czyszczenie kolejki](../utils/shoppingOutboxStorage.ts) uwzględnia UID, parę i profil. [Testy zakresu](../tests/shoppingOutboxStorage.test.ts) oraz kontrola w Chromium. |
| Wysoki | Zapis skarbonki z poprzedniego widoku mógł dotyczyć nowej pary. | [Klient](../composables/duo/useSavings.ts) porównuje konto i parę przed wysyłką i aktualizacją stanu. [Serwer](../functions/src/duoMutations.ts) sprawdza przesłaną parę przed utworzeniem celu i wpłaty. [Test odmowy](../functions/tests/textLimitsFirestore.cjs). |
| Wysoki | Część bezpośrednich zapisów pozwalała podać lub zmienić autora współdzielonego dokumentu. Usuwanie konta korzysta z tych identyfikatorów. | [Reguły](../firestore.rules) wymagają własnego identyfikatora profilu przy tworzeniu zakupów, wydarzeń, posiłków, nastrojów i starszych rysunków. Przy edycji autor pozostaje bez zmian. Testy obejmują dozwolony zapis i odmowę zmiany autora. |
| Wysoki | Kopia zapasowa lub transfer Androida mogły objąć lokalną pamięć aplikacji. | Wyłączono kopie aplikacji oraz wykluczono katalogi lokalne z [kopii](../android/app/src/main/res/xml/backup_rules.xml) i [transferu](../android/app/src/main/res/xml/data_extraction_rules.xml). Ponowna instalacja wymaga logowania. Zmiany oczekujące wyłącznie lokalnie nie przejdą na nowe urządzenie. |
| Wysoki | Import treści mógł czekać na zbyt duże odpowiedzi, a starsze zapisane adresy trafiały bez sprawdzenia do odnośników. | [Pobieranie zewnętrzne](../functions/src/safeExternalFetch.ts) ogranicza czas z DNS i rozmiar odpowiedzi. Importy kontrolują przekierowania. [Walidacja URL](../functions/src/httpUrl.ts) obejmuje też wyświetlanie przepisów i muzyki. Testy dostawców korzystają z lokalnych odpowiedzi. |
| Średni | Zgłoszenie mogło zostać odrzucone podczas równoległego wstrzymywania konta. | [Moderacja](../functions/src/communityModeration.ts) rezerwuje decyzję transakcyjnie. Po błędzie Auth trzeba ponowić tę samą decyzję. |
| Średni | Po rozłączeniu w niedostępnych kanałach mogły pozostać dane obecności, muzyki, zwierzaka i komunikaty. | [Obsługa cofnięcia dostępu](../functions/src/duoAccount.ts) usuwa zawartość kanałów i pozostawia znacznik cofnięcia. Wyzwalacz może bezpiecznie ponowić operację. Nie usuwano historycznych danych z chmury. |
| Średni | Zmiana kategorii zakończona równoczesnym usunięciem produktu mogła cofnąć całą operację. | [Kolejka zakupów](../composables/duo/useShoppingOutbox.ts) po odrzuceniu partii sprawdza aktualny skład kategorii i ponawia zapis po odfiltrowaniu usuniętych lub przeniesionych produktów. [Test selekcji](../tests/shoppingList.test.ts) oraz [test reguł](../functions/tests/shoppingCategoriesFirestore.cjs). |
| Średni | Limit zapisów awatara i diagnostyki zależał od instancji serwera. | Obie ścieżki używają [wspólnego limitu](../functions/src/rateLimit.ts) z wygasaniem i lokalnym trybem awaryjnym. |
| Średni | W projekcie demonstracyjnym jawne wyłączenie historii lokalizacji mogło zostać zignorowane. | [Historia lokalizacji](../functions/src/locationHistory.ts) używa domyślnej wartości emulatora tylko przy braku ustawienia. [Test](../functions/tests/locationHistory.cjs) sprawdza odwołanie, retencję i wyłączenie. |

## Wyniki weryfikacji

Po przerwaniu sesji w tym miejscu brakowało wyników. Zachowane logi potwierdzały 67 testów klienta, 144 testy Functions, 27 testów minigier oraz zakończone kompilacje Nuxt i Androida w trybie debug. Ostatni zapisany przebieg Functions nie obejmował jeszcze testu wspólnego limitu żądań. Brakowało też końcowego wyniku testów na emulatorze Androida.

### Ponowna kontrola 21 grudnia 2026

| Obszar | Zaliczone | Co sprawdzono |
| --- | ---: | --- |
| Klient | 67/67 | Pliki `tests/*.test.ts` i `tests/*.test.cjs`, w tym odzyskanie sesji w Chromium przy opóźnieniu odpowiedzi i testy kolejki zakupów. |
| Functions i reguły | 145/145 | Po ponownej kompilacji uruchomiono `functions/tests/*.cjs` z lokalnymi emulatorami Auth, Functions, Firestore, RTDB i Storage. Kopie reguł i indeksów były identyczne z roboczymi. Zestaw objął [limit współdzielony przez dwie instancje](../functions/tests/rateLimit.cjs). |
| Minigry | 27/27 | `npm --prefix minigames test` z lokalnymi Auth i Firestore. |
| Android JVM | 20/20 | Ponowne wykonanie `:app:testDebugUnitTest --rerun`, w tym testy historii i lokalizacji. |
| Android na emulatorze | 24/24 | Testy instrumentacyjne debug na API 37 w trybie offline, w tym zgody, historia lokalizacji, sesje i widżety. |
| **Razem** | **283/283** | Bez błędów i pominięć. Wcześniejszych przebiegów nie doliczano. |

W trzech projektach npm (klient, Functions, minigry) ponowne `npm audit --package-lock-only` wykazało po 0 zgłoszeń. W pierwotnym wyniku klienta było 6 zgłoszeń. Obecny plik blokady zawiera Vite 8.4.4 i nie zawiera już narzędzia `@capacitor/assets`. Wyniki dotyczą zależności npm w dniu kontroli. Weryfikacja konfiguracji projektu, 11 punktów odniesienia dokumentacji i `git diff --check` zakończyły się poprawnie.

> [!warning] Zakres testów mobilnych
> Wszystkie 185 plików z `assets/public` w testowanym APK debug było zgodnych z lokalną kopią z 7 grudnia. Testy natywne nie potwierdzają działania zmian z 21 grudnia w WebView. Przed testami na telefonach wygenerować aktualny pakiet klienta, zsynchronizować go z platformami i sprawdzić w szczególności zakupy, sesje i przypomnienia. Nie potwierdzono poprawności pakietów wydaniowych.

Emulator Functions używał Node 26.13.1. Projekt docelowo wskazuje Node 22. Przed wydaniem powtórzyć weryfikację w docelowej wersji środowiska. Logi lokalne znajdują się w `.codex/local/release-check-525ed54/` poza Git. Pliki z prefiksem `recheck-` dotyczą wznowionej kontroli. Nie wykonano wdrożenia.

## Ryzyka pozostałe i warunki wydania

1. **iOS.** Na macOS zbudować archiwum z rozszerzeniami i sprawdzić App Groups, Keychain, powrót z tła, APNs oraz usuwanie danych widżetów po rozłączeniu. Na Windows wykonano przegląd wybranych źródeł Swift. Nie uruchomiono Xcode.
2. **Android i iOS.** Na dwóch urządzeniach testowych wykonać logowanie, zmianę konta, rozłączenie i blokadę podczas utraty sieci. Potwierdzić, że lokalizacja, zdjęcia, rysunki i dane widżetów poprzedniej pary znikają. Sprawdzić transfer Androida na czystą instalację, również między urządzeniami różnych producentów. [Zasady kopii Androida](https://developer.android.com/identity/data/autobackup).
3. **Sesje.** Zakończenie sesji wylogowuje obsługiwaną aplikację po odebraniu zmiany. Operacja nie odwołuje wszystkich tokenów Firebase ani wszystkich poświadczeń działających w tle. Interfejs wyjaśnia moment wylogowania. Przed traktowaniem tej opcji jako zabezpieczenia po utracie urządzenia potrzebna jest osobna procedura cofania poświadczeń. [Zarządzanie sesjami Firebase](https://firebase.google.com/docs/auth/admin/manage-sessions).
4. **Przypomnienia.** Sprawdzić na urządzeniach zgodę i odmowę, przełącznik kategorii, brak przypisania, przypisanie drugiej osobie, zmianę i usunięcie terminu, ukończenie oraz odebranie uprawnień. Harmonogram działa co minutę z godzinnym oknem nadrabiania. Zapis znacznika przed wysyłką zapobiega duplikatom. Awaria po jego zapisie może oznaczać utratę powiadomienia. Testy korzystały z atrapy FCM. W repozytorium dawny service worker PWA jest wycofany.
5. **Pamięć i synchronizacja.** Zwykłe wylogowanie zachowuje kolejkę offline do ponownego zalogowania na to samo konto. Nie stanowi to wymazania danych urządzenia. Sprawdzić dużą listę i równoczesne przenoszenie produktów na dwóch telefonach. Próba ponowienia po odrzuceniu partii nie rozwiązuje wszystkich konfliktów między zapisami.
6. **Infrastruktura.** Zweryfikować wdrożone reguły i indeksy, IAM, App Check, flagę historii lokalizacji, TTL, sekrety i pracę harmonogramów. Zweryfikować zgodność ze starszymi klientami zapisującymi autorów. Wdrożenie klienta wymaga obsługi `tasks/create`, nowych danych kategorii i ustawienia `taskReminders` po stronie serwera. Osobno ocenić retencję dawnych, osieroconych kanałów RTDB. Bez migracji historycznej poprawka obejmuje obsługiwane rozłączenia.
7. **Zakres regresji.** Zestaw automatyczny nie odtwarza każdej interakcji. Sprawdzić oba systemy z zegarem przesuniętym względem serwera, zmianą strefy czasowej i przejściem na czas letni. Przetestować łącza kalendarza, rzeczywiste importy, muzykę i minigry przy zmianie sieci. Prawdziwych dostawców i kont produkcyjnych nie użyto.
