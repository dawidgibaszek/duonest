---
title: "Ryzyka i granice weryfikacji"
reviewed: 2026-12-04
source_commit: "7afd02ed1c28f1f44f38c29851aef7d402a811bc"
tags:
  - duonest
  - architecture
---

# Ryzyka i granice weryfikacji

## Obszary wpływu

| Obszar | Ryzyko i sposób sprawdzenia |
| --- | --- |
| Dwa tryby lokalnego SPA | Domyślny proxy developerski może kierować API do publicznego wdrożenia. Testy z operacjami na danych uruchamiaj przez `FIREBASE_USE_EMULATORS=1` i potwierdź projekt demonstracyjny. |
| Członkostwo w dwóch bazach | Kształt i odwołanie członkostwa wpływają na dane trwałe i obecność. Po zmianach parowania sprawdź oba magazyny, odłączenie, ponowienie i wymianę sesji. |
| Dostęp przez API i SDK | Zmiana jednego poziomu może pozostawić inną ścieżkę zapisu lub odczytu. Sprawdź middleware, autoryzację domenową, reguły dostępu i zachowanie klientów. |
| Prywatność | Lokalizacja, awatary, tokeny, logi natywne, poświadczenia widgetów i linki kalendarza wymagają danych syntetycznych oraz ograniczonego logowania. |
| Zgodność z wydanymi aplikacjami | Zmiany kontraktów API, widgetów, Swift/Java, app links, ustawień Remote Config i pamięci lokalnej mogą wpływać na istniejące instalacje. Sprawdź stare i nowe kształty danych. |
| Współbieżność | Zadania, oszczędności, portfel pet, szafa i wyniki gier mają skutki transakcyjne. Weryfikuj stan po ponowieniu, równoczesnej akcji, częściowym błędzie i utracie sieci. |
| Import treści | Podgląd odnośników i import przepisów wykonują wywołania sieciowe. Uwzględnij zachowanie filtrów po przekierowaniach i obsługę odpowiedzi zewnętrznych. |

Źródła to [proxy Nuxt](../../nuxt.config.ts), [konto](../../functions/src/duoAccount.ts), [reguły Firestore](../../firestore.rules), [reguły RTDB](../../database.rules.json), [lokalizacja](../../functions/src/duoLocation.ts), [widgety](../../functions/src/widgetAccess.ts), [zgodność klientów](../../functions/src/clientAccess.ts), [mutacje](../../functions/src/duoMutations.ts), [wyniki gier](../../minigames/gameResults.mjs) i [pobieranie treści](../../functions/src/safeExternalFetch.ts).

## Interpretacja wyników

- Skan statyczny nie odzwierciedla całego runtime. Nuxt używa automatycznych importów i routingu plikowego, a połączenia między aplikacją, Hostingiem, SDK Firebase, triggerami, pluginami platform i Colyseus obejmują granice procesów. Potwierdzaj krawędzie grafu w entry pointach, konfiguracji i testach. [Nuxt](../../nuxt.config.ts), [Hosting i rewrites](../../firebase.json), [triggery](../../functions/src/index.ts), [Capacitor](../../capacitor.config.ts), [minigry](../../minigames/server.mjs).
- Rozpoznane testy obejmują runner Node minigier, testy instrumentacyjne widgetów Androida i istniejące skrypty kontroli dostępu. Pełne pokrycie ścieżek aplikacji, ręcznych operacji migracyjnych oraz możliwych konfiguracji iOS/Android wymaga osobnego sprawdzenia. [Pakiet minigier](../../minigames/package.json), [testy Android](../../android/app/src/androidTest/java/com/belka/duonest/widget/), [raport lokalny](../../security/artex/LOCAL-AUDIT.md).
- Historyczny audyt lokalny opisuje różnice nagłówków emulatora i konfiguracji repozytorium. Zachowanie produkcyjnego Hostingu, rolę zdalnych poświadczeń i aktywne tryby App Check potwierdź osobno. [Audyt](../../security/artex/LOCAL-AUDIT.md), [Hosting](../../firebase.json), [App Check](../../functions/src/clientAccess.ts).
