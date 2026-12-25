---
title: "DuoNest — istniejące zasady interfejsu"
reviewed: 2026-12-04
source_commit: "7afd02ed1c28f1f44f38c29851aef7d402a811bc"
tags:
  - duonest
  - architecture
---

# DuoNest — istniejące zasady interfejsu

## Źródło prawdy

- [Obsługa klawiatury](../../plugins/modal-keyboard.client.ts) ustawia `data-dn-keyboard` na aktywnej warstwie. Arkusz `main.css` dopasowuje wysokość aplikacji lub modalu do widocznego obszaru, w trybie kompaktowym zmniejsza nagłówek i pozwala przewijać długie pola tekstowe. Przy formularzach sprawdź też szerokość kolumny z przewijanymi listami oraz dostępność przycisku zapisu po otwarciu klawiatury.

- `assets/css/main.css` definiuje tokeny `--dn-*` i ich mapowanie na właściwości Ionic. Bazowe powierzchnie używają `--dn-bg` i `--dn-canvas`, tekst `--dn-ink`, obramowania `--dn-line`, a akcenty `--dn-accent*`. Istnieją aliasy `--dn-cream*` i warianty `.section-page--*` dla modułów. Kolory zakotwicz w aktualnej sekcji, korzystając z istniejących tokenów. [Tokeny](../../assets/css/main.css), [kolory profilu](../../utils/duoColors.ts).
- Typografia aplikacji jest oparta o lokalnie dostarczany Nunito, z zapasowymi krojami systemowymi. Style ekranów wejścia i konta korzystają z tokenów `--dn-auth-*`; style minigier są w osobnym arkuszu. [Style główne](../../assets/css/main.css), [style konta](../../assets/css/auth.css), [minigry](../../assets/css/pet-minigame.css).
- Tło odsłaniane podczas odświeżania gestem przejmuje tło bieżącego `ion-content`. Wskaźnik odświeżania używa tokenów sekcji dla tła, obramowania i ikony. [Style główne](../../assets/css/main.css).
- Odstępy i geometria wynikają z istniejących ekranów, arkuszy i komponentów. Współdziel ramę, promienie, tło, odstępy i obszary bezpieczne z najbliższym wzorcem ekranu. Sprawdzaj `env(safe-area-inset-*)`, pozycję klawiatury oraz zachowanie dolnej nawigacji oddzielnie dla web, Androida i iOS. [Nawigacja](../../pages/tabs.vue), [arkusz główny](../../assets/css/main.css), [modal i klawiatura](../../plugins/modal-keyboard.client.ts), [pasek systemowy](../../plugins/status-bar.client.ts).
- Używaj Ionicons lub istniejących SVG przez właściwy komponent. UI i powiadomienia tworzone przez aplikację są bez emoji. W copy dotyczącym konkretnej osoby stosuj ustawioną formę gramatyczną, a w razie braku preferencji neutralne słownictwo. [Ikony](../../components/DuoIcon.vue), [ikony Gniazdka](../../components/DuoNestIcon.vue), [gramatyka klienta](../../composables/duo/useGrammar.ts), [gramatyka serwera](../../functions/src/duoGrammar.ts), [instrukcje](../../AGENTS.md).

## Wzorce komponentów

| Element | Istniejący wzorzec |
| --- | --- |
| Linki tekstowe | `main.css` zachowuje przezroczyste tło `.dn-button-link` i `.dn-auth-link`. Fokus klawiatury ma obrys o grubości 2 px. Kolory linków logowania określa `auth.css` przez `--dn-auth-ink` i `--dn-auth-muted`. |
| Dostęp do konta | [DuoAuthHero](../../components/DuoAuthHero.vue) łączy logo, nagłówek i zawartość w jednej białej karcie. Ten sam układ obejmuje [akceptację regulaminu](../../pages/zasady-spolecznosci.vue). Główne przyciski korzystają z `--dn-accent` i `--dn-accent-ink`. Logowanie i rejestracja pokazują Google i Apple przed formularzem e-mail. [DuoAuthField](../../components/DuoAuthField.vue) z ikoną umieszcza etykietę nad polem. Sprawdź fokus i widoczność przycisku po otwarciu klawiatury. |
| [Konfiguracja Gniazdka](../../pages/onboarding.vue) | Każdy krok korzysta z tej samej karty co logowanie. Licznik i pasek postępu odpowiadają dostępnym krokom. Na długiej liście zakładek nawigacja pozostaje przy dolnej krawędzi. W pozostałych krokach znajduje się pod formularzem. |
| [Ustawienia](../../components/DuoNestSettings.vue) | Panele ustawień, profilu i [wyboru zakładek](../../components/DuoFeatureSettings.vue) używają klasy `dn-settings`. Ikony, statusy i podpowiedzi korzystają z odcieni `--dn-accent`. Własne kolory zachowują awatary, próbki kolorów i logo usług. |
| Klawiatura ekranowa | [Obsługa fokusu](../../plugins/modal-keyboard.client.ts) dopasowuje aktywną stronę lub modal do [widocznego obszaru](../../utils/keyboardViewport.ts). Uwzględnia zmianę rozmiaru WebView, przewinięcie widoku i wysokość klawiatury z Capacitor. Formularz powinien mieć przewijaną treść między nagłówkiem a stopką. Przy otwartej klawiaturze długie pola `ion-textarea` z `auto-grow` przewijają tekst wewnątrz pola. Sprawdź zmianę pola, wpisywanie wielu wierszy i przywrócenie układu po zamknięciu klawiatury. |
| Dolne arkusze i potwierdzenia | Przyciemnienie dolnego arkusza ustępuje w rytmie ruchu panelu. Podczas przeciągania dopasowuje się do jego położenia. W potwierdzeniu tło gaśnie przed końcem przejścia panelu. Sprawdź zamknięcie przyciskiem, dotknięciem tła i gestem, a także obsługę klawiatury i kolejność fokusu. [Modale Ionic](../../plugins/modal-motion.client.ts), [arkusze akcji](../../components/DuoActionSheet.vue), [potwierdzenia](../../components/DuoConfirmModal.vue), [sekwencja ekranów](../../composables/useSheetTransition.ts). |
| Komunikaty i stany | [DuoToast](../../components/DuoToast.vue) wyświetla krótki tekst w jednym wierszu bez przewijania. Z danych użytkownika można wstawić tylko imię. W takim przypadku przekaż do `triggerToast` również `shortMessage` bez imienia na wypadek braku miejsca. Sprawdź szerokość tekstu z ikoną i przyciskiem zamknięcia. `DuoOfflineScreen.vue` i `DuoRequiredUpdate.vue` pokazują stany wymagające działania. |
| Start aplikacji | [Szablon przed uruchomieniem JavaScriptu](../../spa-loading-template.html) i [DuoBoot](../../components/DuoBoot.vue) korzystają ze [wspólnych stylów](../../public/boot.css). Sprawdzanie aktualizacji i odtwarzanie sesji zachowują ten sam układ. Wolne połączenie nie wyświetla przycisków odzyskiwania sesji. Przy ograniczonym ruchu serce i kropki pozostają nieruchome. |
| Sekcje domu | `pages/tabs.vue` udostępnia wspólny nagłówek Gniazdka, Organizacji i Rozrywki. `pages/tabs/nest.vue` umieszcza go przez `Teleport` poza przesuwanymi stronami. Przy przejściu do Zwierzaka nagłówek się chowa. Wewnątrz sekcji z `DuoSectionMenu.vue` widoczny jest własny pasek powrotu `DuoSectionBack.vue`. |
| Ruch i ilustracje | `pages/tabs.vue` oraz style auth uwzględniają `prefers-reduced-motion`. Grafika pet używa także Rive. Zachowuj możliwość wykonania podstawowych czynności bez animacji. |
| Wczytywanie zwierzaka | W pokoju trzy łapki unoszą się kolejno w miejscu zwierzaka, aż Rive wyrenderuje postać ze strojem. Przy ograniczonym ruchu łapki są nieruchome. Czytnik ekranu odczytuje etykietę stanu. Garderoba i Sklep nadal mogą wyświetlać statyczny podgląd. |
| Pokoje zwierzaka | [DuoPetTab](../../components/DuoPetTab.vue) ustawia postać i przedmioty względem tła poddasza. Po zmianie ilustracji sypialni sprawdź pozycję lampki oraz maskę okna dachowego podczas gaszenia i zapalania światła. |
| Przedmioty w pokojach | [DuoPetPropHint](../../components/DuoPetPropHint.vue) pokazuje nazwę akcji przy lodówce, konsoli, lampce, mydle, słuchawce prysznicowej i piłce. Podpis jest częścią przycisku. Znika, gdy akcja jest niedostępna lub trwa przeciąganie. Przy ograniczonym ruchu pozostaje nieruchomy. Położenie dyszy w [shower.svg](../../public/pet-rooms/shower.svg) wyznacza początek strumienia w [DuoPetBath](../../components/DuoPetBath.vue). |
| Salon gier | [DuoPetTab](../../components/DuoPetTab.vue) udostępnia wspólne tło pokoju, kremowe powierzchnie i okładki 3∶2 dla listy gier i poczekalni. Na okładkach występują parami kot, pies i królik. [Style minigier](../../assets/css/pet-minigame.css) określają wygląd poczekalni, liczników i wyniku. Na niskim ekranie w poziomie gry przenoszą liczniki lub sterowanie obok planszy. |
| Widżety ekranu głównego | Rysunek, lokalizacja i zwierzak mają na iPhonie wersję małą, średnią i dużą. Mała jest pierwsza w deklaracji WidgetKit. Na Androidzie domyślny rozmiar to 1×1 i można zmieniać oba wymiary. Najmniejszy układ pokazuje główny obraz lub stan, a większe odsłaniają szczegóły. [iOS](../../ios/App/DuoNestWidget/), [Android](../../android/app/src/main/java/com/belka/duonest/widget/). |
| Widżety ekranu blokady | Rysunek i lokalizacja są osobnymi pozycjami w selektorze blokady. Na iPhonie rysunek ma wariant okrągły i prostokątny, a lokalizacja prostokątny. Przezroczyste kreski rysunku i tekst przejmują kolor systemu. Na Androidzie układ dopasowuje się do panelu widżetów na urządzeniach, które go udostępniają. Lokalizacja na blokadzie pokazuje dane tekstowo. [iOS](../../ios/App/DuoNestWidget/), [Android](../../android/app/src/main/java/com/belka/duonest/widget/). |

Źródła wzorców to [komponenty](../../components/), [animacja arkuszy](../../composables/useSheetTransition.ts), [tryb ograniczonego ruchu](../../pages/tabs.vue), [Rive](../../utils/petRive.ts) i [preferencje](../../utils/duoPersonalizationUi.ts).

## Weryfikacja zmian wizualnych

1. Obserwuj istniejący ekran oraz porównywalną sekcję. Ustal kierunek wizualny uwzględniający ich wzorce i wymagania zadania.
2. Zaimplementuj widok z istniejącymi tokenami i komponentami. Przejdź do funkcji jej zwykłym punktem wejścia na danych syntetycznych.
3. Uruchom aplikację lokalnie. Zrób zrzuty widoku w co najmniej dwóch istotnych rozmiarach oraz dla stanów zmienionych przez zadanie.
4. Oceń rzeczywisty wygląd, kontrast, hierarchię i czytelność. Sprawdź kliknięcie, dotyk, klawiaturę, fokus, responsywność i ograniczenie ruchu. Dla zmian zależnych od platformy użyj emulatora lub urządzenia.
5. Popraw znalezione problemy, powtórz ścieżkę użytkownika, a do wyniku dołącz zrzuty i rozmiary. Build jest kontrolą kompilacji. Wygląd i zachowanie weryfikuj w uruchomionym UI.

Narzędzia projektowe i ich sposób instalacji opisuje konfiguracja środowiska. Bieżące pokrycie kontrastu i dostępności całej aplikacji pozostaje niezweryfikowane.
