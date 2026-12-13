# Materiały zwierzaka

Ten katalog zawiera pliki dla narzędzi, emulatorów i testów. Ścieżki obiektów w Firebase Storage są niezależne od nazw katalogów w repozytorium.

| Katalog | Zastosowanie |
| --- | --- |
| `rigs/` | Modele Rive dla emulatora i migracji. Starsze wersje królika są nadal używane przez [migrację garderoby](../../scripts/migrate-pet-wardrobe-storage.ts). |
| `runtime/` | Modele, palety i podglądy do [publikacji wersjonowanej paczki](../../scripts/sync-pet-cosmetic-runtime.ts). |
| `wardrobe/` | Katalog, grafiki i animacje garderoby. Podkatalog `built-in/` zawiera oryginały wbudowanych akcesoriów i białej sierści. |
| `food/` | Katalog jedzenia i obrazy WebP dla [lokalnego emulatora](../../scripts/seed-dev-firebase.ts). |
| `archive/` | Starsze grafiki bez bieżących odwołań w kodzie. |

Podglądy w [assets/pet-previews](../../assets/pet-previews/) są używane przez aplikację przed pobraniem manifestu oraz przez skrypt publikacji. Grafiki minigier pozostają w `assets/`, a pokoje i waluty w `public/`.
