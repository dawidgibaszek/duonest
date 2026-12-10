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

- `assets/css/main.css` definiuje tokeny `--dn-*` i ich mapowanie na właściwości Ionic. Bazowe powierzchnie używają `--dn-bg` i `--dn-canvas`, tekst `--dn-ink`, obramowania `--dn-line`, a akcenty `--dn-accent*`. Istnieją aliasy `--dn-cream*` i warianty `.section-page--*` dla modułów. Kolory zakotwicz w aktualnej sekcji, korzystając z istniejących tokenów. [Tokeny](../../assets/css/main.css), [kolory profilu](../../utils/duoColors.ts).
- Typografia aplikacji jest oparta o lokalnie dostarczany Nunito, z zapasowymi krojami systemowymi. Style ekranów wejścia i konta korzystają z tokenów `--dn-auth-*`; style minigier są w osobnym arkuszu. [Style główne](../../assets/css/main.css), [style konta](../../assets/css/auth.css), [minigry](../../assets/css/pet-minigame.css).
- Tło odsłaniane podczas odświeżania gestem przejmuje tło bieżącego `ion-content`. Wskaźnik odświeżania używa tokenów sekcji dla tła, obramowania i ikony. [Style główne](../../assets/css/main.css).
- Odstępy i geometria wynikają z istniejących ekranów, arkuszy i komponentów. Współdziel ramę, promienie, tło, odstępy i obszary bezpieczne z najbliższym wzorcem ekranu. Sprawdzaj `env(safe-area-inset-*)`, pozycję klawiatury oraz zachowanie dolnej nawigacji oddzielnie dla web, Androida i iOS. [Nawigacja](../../pages/tabs.vue), [arkusz główny](../../assets/css/main.css), [modal i klawiatura](../../plugins/modal-keyboard.client.ts), [pasek systemowy](../../plugins/status-bar.client.ts).
- Używaj Ionicons lub istniejących SVG przez właściwy komponent. UI i powiadomienia tworzone przez aplikację są bez emoji. W copy dotyczącym konkretnej osoby stosuj ustawioną formę gramatyczną, a w razie braku preferencji neutralne słownictwo. [Ikony](../../components/DuoIcon.vue), [ikony Gniazdka](../../components/DuoNestIcon.vue), [gramatyka klienta](../../composables/duo/useGrammar.ts), [gramatyka serwera](../../functions/src/duoGrammar.ts), [instrukcje](../../AGENTS.md).

## Wzorce komponentów

| Element | Istniejący wzorzec |
| --- | --- |
| Pola konta | `DuoAuthField.vue` i style `auth.css`. Sprawdź etykietę i fokus. |
| Dolne arkusze i potwierdzenia | Przyciemnienie dolnego arkusza ustępuje w rytmie ruchu panelu. Podczas przeciągania dopasowuje się do jego położenia. W potwierdzeniu tło gaśnie przed końcem przejścia panelu. Sprawdź zamknięcie przyciskiem, dotknięciem tła i gestem, a także obsługę klawiatury i kolejność fokusu. [Modale Ionic](../../plugins/modal-motion.client.ts), [arkusze akcji](../../components/DuoActionSheet.vue), [potwierdzenia](../../components/DuoConfirmModal.vue), [sekwencja ekranów](../../composables/useSheetTransition.ts). |
| Komunikaty i stany | `DuoToast.vue`, `DuoOfflineScreen.vue`, `DuoRequiredUpdate.vue`. Pokaż oczekiwanie, brak danych, błąd lub przerwanie tam, gdzie użytkownik może je napotkać. |
| Sekcje domu | `DuoSectionMenu.vue`, `DuoSectionBack.vue`, `pages/tabs/nest.vue`. Możliwe są układ i preferencje widoczności użytkownika. |
| Ruch i ilustracje | `pages/tabs.vue` oraz style auth uwzględniają `prefers-reduced-motion`. Grafika pet używa także Rive. Zachowuj możliwość wykonania podstawowych czynności bez animacji. |
| Wczytywanie zwierzaka | `DuoPetCharacter.vue` pokazuje statyczny wizerunek w miejscu animacji. Zakładka Zwierzak, Garderoba i Sklep współdzielą klatkę dla tego samego wyglądu w obrębie sesji aplikacji. Garderoba i Sklep zatrzymują odtwarzanie po zamknięciu i używają tego samego podglądu przy następnym otwarciu. |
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
