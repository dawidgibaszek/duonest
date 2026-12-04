---
title: Lokalny indeks kodu
date: 2026-12-04
verified_commit: "7afd02ed1c28f1f44f38c29851aef7d402a811bc"
tags:
  - codex
  - navigation
---

# Lokalny indeks kodu

Indeks działa w terminalu na plikach śledzonych przez Git. Do parsowania używa zależności przypiętych przez projekt, TypeScript z pakietu `functions` i kompilatora Vue SFC z pakietu głównego. Uruchom polecenia z katalogu roboczego DuoNest po zainstalowaniu zależności obu pakietów. Opcjonalny argument `--limit N` ogranicza wynik do 1–100 rekordów. [Kod implementacji](../../tools/agent/code-index.mjs)

| Polecenie po `node tools/agent/code-index.mjs` | Wynik |
| --- | --- |
| `build` | Odświeża indeks na żądanie, parsując tylko nowe i zmienione pliki |
| `status` | Sprawdza commit oraz zmiany w katalogu roboczym i informuje, czy indeks trzeba odświeżyć |
| `symbol publishDuoLocation` | Podaje deklaracje o dokładnej nazwie |
| `refs publishDuoLocation` | Klasyfikuje wystąpienia jako deklaracje, importy, wywołania lub pozostałe referencje |
| `impact functions/src/duoLocation.ts --limit 12` | Pokazuje zależności przychodzące do trzech kroków, w tym testy powiązane statycznym importem |
| `trace plugins/duo-location.client.ts functions/src/duoLocation.ts` | Znajduje najkrótszą znaną ścieżkę między plikami |
| `changes --limit 12` | Analizuje śledzone pliki źródłowe zmienione względem `HEAD` i oznacza usunięte pliki jako nieobecne w bieżącym indeksie |
| `cycles --limit 12` | Pokazuje przykładowe cykle statycznych importów |

`impact` i `trace` przyjmują również nazwę deklaracji wskazującą na jeden plik. Przy niejednoznacznej nazwie wybierz plik z listy. Użyj `rg -n` do potwierdzenia wyników w kodzie i wyszukania zależności poza indeksem.

## Zakres i bezpieczeństwo

Źródłami są wybrane śledzone moduły Vue, JS i TS, kod Java/Kotlin/Swift, reguły Firebase oraz wybrane konfiguracje źródłowe. Indeks odrzuca m.in. pliki środowiskowe, ścieżki o nazwach sugerujących poświadczenia, pliki generowane, większe niż 1 MiB, binaria i dowiązania. Przechowuje nazwy symboli i pozycje, identyfikatory plików oraz informacje potrzebne do rozpoznania krawędzi. Nie wymaga sieci i nie wykonuje indeksowanego kodu.

Ignorowany przez Git plik `.codex/cache/code-index.json` powstaje osobno w każdym Git worktree. Zbuduj go w nowym worktree po instalacji zależności. Przy przeniesieniu na inną maszynę odtwórz go poleceniem `build`. Przy wycofaniu konfiguracji można usunąć sam plik indeksu. Zachowaj indeks lokalnie, ponieważ nazwy i relacje nadal opisują prywatny kod.

> [!note] Granice analizy
> Referencje są rozpoznawane składniowo, bez pełnego wiązania typów. Połączenie HTTP opiera się na dosłownej ścieżce i metodzie, regule Hosting i rejestracji Express. Indeks nie rozwiązuje automatycznie ścieżek składanych dynamicznie, Nuxt auto-importów jako krawędzi, wyrażeń z szablonów Vue, typów natywnych ani operacji Firestore w czasie wykonania. Natywne deklaracje klas i funkcji są wyszukiwane tekstowo. Wspólny plik z trasami może rozszerzyć wynik `impact` o klienty innych tras. Pliki obecne wyłącznie w poprzednim commicie sprawdź w osobnym worktree. [Reguła Hosting](../../firebase.json#L55)

## Próba na DuoNest

`trace` odnalazł import klienta lokalizacji, żądanie `POST /api/location/update` i import backendu z pliku rejestrującego trasę. Weryfikacja kodu potwierdziła właściwe wywołanie `publishDuoLocation` w handlerze. `impact` odnalazł również test backendu korzystający ze ścieżki `functions/lib` po kompilacji. [Plugin](../../plugins/duo-location.client.ts#L6) · [Composable](../../composables/useDuoLocation.ts#L166) · [Handler](../../functions/src/index.ts#L179) · [Test](../../functions/tests/duoLocation.cjs#L3)

Raport bazowy pokazał jeden cykl importów między formatterem i scraperem przepisów. Import `ScrapedRecipeData` jest wyłącznie typem i znika po kompilacji, więc ten cykl składniowy nie tworzy dwukierunkowej zależności w czasie wykonania. [Formatter](../../functions/src/groqRecipeFormatter.ts#L3) · [Scraper](../../functions/src/recipeScraper.ts#L16)

W pomiarze lokalnym na Windows indeks objął 326 plików, 694 krawędzie i 10 892 deklaracje bez diagnostyk parsera. Pełne przebudowanie po zmianie narzędzia zajęło około 2,50 s, a odświeżenie bez zmian 0,989 s i użyło ponownie wszystkich 326 plików. W pojedynczej próbie `refs publishDuoLocation` zajęło 369 ms i zwróciło 532 bajty. Ograniczone `rg -n -w publishDuoLocation functions/src functions/tests` zajęło 40 ms i zwróciło 650 bajtów. Przy rozpoznanej nazwie szybszy jest `rg`. Przewaga indeksu pojawia się przy łączeniu plików, ścieżek HTTP i testów.

Test `node --test tools/agent/code-index.test.mjs` używa tymczasowego repozytorium i sprawdza aktualizację jednego pliku, odmowę zapytania do nieaktualnego indeksu, wykluczenia, ścieżkę Vue → Express i mapowanie testu do źródła. [Kod testu](../../tools/agent/code-index.test.mjs)

## Ocena narzędzi

| Narzędzie | Status | Ustalenie |
| --- | --- | --- |
| Lokalny indeks DuoNest | INSTALLED AND VERIFIED | Działa na już zainstalowanych parserach. Bez procesu MCP, hooków, telemetrii i dodatkowych usług. |
| GitNexus | NOT REQUIRED | Dokumentacja opisuje obsługę Vue/TypeScript i lokalny graf. Sprawdzony manifest 1.6.12 wskazuje licencję PolyForm Noncommercial. Zakres ewentualnego użycia komercyjnego DuoNest jest niezweryfikowany. `postinstall` przygotowuje paczki Tree-sitter i wywołuje proces budowania gramatyk. Domyślne `analyze` zapisuje instrukcje agentów i hooki. Wariant `--index-only` je omija. [Repozytorium](https://github.com/abhigyanpatwari/GitNexus) · [Manifest](https://github.com/abhigyanpatwari/GitNexus/blob/main/gitnexus/package.json) |
| CodeGraphContext | NOT REQUIRED | Sprawdzony manifest źródłowy 0.6.13 wymaga Pythona 3.10+. Repozytorium ma licencję MIT i oferuje osadzone bazy grafowe oraz wariant Docker. Dokumentacja projektu nie potwierdza pokrycia Vue SFC. [Repozytorium](https://github.com/CodeGraphContext/CodeGraphContext) · [Manifest](https://github.com/CodeGraphContext/CodeGraphContext/blob/main/pyproject.toml) |

Przegląd alternatyw ograniczył się do publicznego kodu, manifestów i dokumentacji. Nie uruchomiono ich instalatorów i nie zweryfikowano ich pełnej telemetrii, zależności przechodnich ani zachowania runtime.
