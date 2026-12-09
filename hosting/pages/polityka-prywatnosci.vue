<script setup lang="ts">
import LegalPage from '../components/LegalPage.vue'
</script>

<template>
  <LegalPage title="Polityka prywatności">
    <p>Nazywam się Dawid Gibaszek. Prowadzę DuoNest jako osoba fizyczna i jestem administratorem danych związanych z aplikacją i stroną duonestapp.pl. W sprawach prywatności napisz do mnie na <a href="mailto:kontakt@duonestapp.pl">kontakt@duonestapp.pl</a>.</p>

    <h2>Jak korzystam z danych</h2>
    <ul>
      <li><strong>Konto i profil.</strong> Adres e-mail, identyfikator konta i poświadczenia logowania służą do utworzenia i ochrony konta. W profilu możesz zapisać m.in. nazwę, awatar, ustawienia wyglądu i formę językową. Przy logowaniu przez Apple lub Google usługa otrzymuje dane potrzebne do zalogowania, zgodnie z wyborem dokonanym u dostawcy.</li>
      <li><strong>Gniazdko i gry.</strong> DuoNest zapisuje kod i dane parowania oraz treści i aktywności używane w aplikacji, np. listy, zadania, plany, notatki o nastroju, rysunki, wpisy skarbonki i wyniki gier. Wspólne treści oraz dane profilowe, takie jak nazwa i awatar, widzi druga osoba w Twoim Gniazdku.</li>
      <li><strong>Lokalizacja.</strong> Po włączeniu wybranej funkcji i udzieleniu wymaganych uprawnień DuoNest może pobierać lokalizację, w tym dokładne współrzędne, również w tle, gdy aplikacja jest zamknięta lub nieużywana. Jeśli udostępniasz pozycję, druga osoba w parze może odświeżyć odczyt ręcznie, a mapa lub widżet mogą go odświeżać automatycznie. Odczyt może też zawierać poziom baterii. Jeśli osobno włączysz historię podróży, DuoNest zapisze Twoje trasy. Druga osoba zobaczy je po udostępnieniu historii lub wybranej podróży. Urządzenie może użyć danych o ruchu, aby rozpoznać typ podróży, jeśli udzielisz osobnej zgody. Obie funkcje lokalizacji możesz wyłączyć niezależnie.</li>
      <li><strong>Urządzenie, sesje i powiadomienia.</strong> Do obsługi logowania, powiadomień i widżetów używam identyfikatorów instalacji, tokenów oraz informacji o urządzeniu i wersji aplikacji. Adres IP i zdarzenia techniczne mogą być przetwarzane w celu ochrony usługi i ograniczania nadużyć.</li>
      <li><strong>Analityka i diagnostyka.</strong> Obie funkcje są domyślnie wyłączone. Jeśli włączysz analitykę, Firebase Analytics otrzyma informacje o użyciu ekranów i funkcji oraz identyfikator instalacji. Jeśli włączysz diagnostykę, DuoNest może otrzymywać raporty techniczne z licznikami awarii i pomiarami wydajności. Zgodę na każdą funkcję możesz wyrazić osobno w konfiguracji lub ustawieniach i w każdej chwili ją cofnąć.</li>
      <li><strong>Integracje i import.</strong> Po połączeniu Last.fm DuoNest pobiera informacje o słuchanych utworach i udostępnia je w Gniazdku. Przy wyszukiwaniu filmów DuoNest wysyła zapytanie do TMDB. Przy imporcie pobiera zawartość wskazanego publicznego linku. Po potwierdzeniu zgody tekst przepisu może zostać przekazany do Groq, który porządkuje go za pomocą AI.</li>
      <li><strong>Pomoc i bezpieczeństwo.</strong> Kiedy piszesz do mnie, korzystam z adresu e-mail i informacji w wiadomości, żeby odpowiedzieć. Przy zgłoszeniu przez aplikację zapisuję dane pozwalające ustalić, których kont lub Gniazdka dotyczy sprawa, wybrany powód oraz opis, jeśli go podasz. Zapisuję też dane o blokadzie, aby uniemożliwić ponowne sparowanie do czasu jej cofnięcia.</li>
    </ul>

    <h2>Dane zapisane na urządzeniu</h2>
    <p>DuoNest zapisuje na urządzeniu dane potrzebne do utrzymania sesji, zapamiętania ustawień i obsługi funkcji dostępnych bez sieci. Dostawcy logowania mogą korzystać z własnych plików cookie.</p>

    <h2>Podstawy przetwarzania</h2>
    <ul>
      <li>Dane konta oraz dane potrzebne do synchronizacji i działania wybranych funkcji przetwarzam w celu świadczenia usługi (art. 6 ust. 1 lit. b RODO). Do założenia konta potrzebuję danych logowania. Pozostałe informacje podajesz w zakresie potrzebnym do funkcji, z których korzystasz.</li>
      <li>Na podstawie zgody przetwarzam lokalizację i dane używane do rozpoznawania podróży oraz zbieram dobrowolną analitykę i diagnostykę. Osobną zgodę możesz wyrazić na przekazanie tekstu przepisu do Groq (lit. a).</li>
      <li>Uzasadnionym interesem jest zabezpieczenie usługi, zapobieganie nadużyciom, rozpatrywanie zgłoszeń oraz ustalanie lub dochodzenie roszczeń (lit. f). Gdy prawo wymaga zachowania danych, podstawą jest obowiązek prawny (lit. c).</li>
    </ul>

    <h2>Kto otrzymuje dane</h2>
    <p>Google Firebase i Google Cloud obsługują m.in. konto, przechowywanie danych, synchronizację, powiadomienia, analitykę i grę online. Resend dostarcza wiadomości związane z kontem, np. linki do potwierdzenia adresu lub resetowania hasła. Na iOS Apple obsługuje m.in. logowanie Apple, mapę i powiadomienia, a na Androidzie mapę może obsługiwać Google. Last.fm, TMDB i Groq otrzymują dane potrzebne do opisanych wyżej integracji.</p>
    <p>Niektórzy dostawcy mogą przetwarzać dane poza Europejskim Obszarem Gospodarczym, w tym w USA. Warunki dostawców opisują stosowane mechanizmy, takie jak decyzja o odpowiednim stopniu ochrony lub standardowe klauzule umowne. Informację o zabezpieczeniach konkretnego przekazania i sposobie uzyskania ich kopii możesz uzyskać, pisząc na adres kontaktowy. <a href="https://firebase.google.com/support/privacy/">Prywatność Firebase</a>, <a href="https://resend.com/security/gdpr">przetwarzanie danych przez Resend</a>, <a href="https://console.groq.com/docs/legal/customer-data-processing-addendum">warunki przetwarzania danych przez Groq</a>.</p>

    <h2>Jak długo przechowujemy dane</h2>
    <p>Dane konta i treści zapisane w DuoNest przechowuję przez okres potrzebny do obsługi konta i Gniazdka, do ich usunięcia. Historia podróży jest dostępna przez wybrany okres 7, 30 lub 90 dni od zapisania. Raporty diagnostyczne wysłane do DuoNest wygasają po 30 dniach. Zgłoszenia przechowuję przez czas potrzebny na ich rozpatrzenie. Dane niezbędne do realizacji obowiązku prawnego lub rozpatrzenia roszczeń mogę przechowywać dłużej, przez okres wynikający z tego celu.</p>

    <h2>Twoje ustawienia i prawa</h2>
    <p>Udostępnianie pozycji i zapisywanie historii możesz wyłączyć osobno. Możesz również wyczyścić historię, odłączyć Last.fm, zmienić zgodę na analitykę lub diagnostykę oraz zarządzać uprawnieniami w ustawieniach urządzenia. Cofnięcie zgody działa na przyszłość.</p>
    <p>Konto możesz usunąć w edycji profilu lub <a href="/usun-konto">na stronie usuwania konta</a>. Usunięcie konta kończy członkostwo w parze i usuwa aktualne wspólne Gniazdko. Druga osoba zachowuje własne konto, profil i prywatną historię lokalizacji.</p>
    <p>Możesz poprosić o dostęp do swoich danych, ich sprostowanie, usunięcie, ograniczenie przetwarzania lub przeniesienie, kiedy pozwalają na to przepisy. Możesz też wnieść sprzeciw wobec przetwarzania opartego na uzasadnionym interesie. W tych sprawach napisz na <a href="mailto:kontakt@duonestapp.pl">kontakt@duonestapp.pl</a>. Masz również prawo złożyć skargę do <a href="https://uodo.gov.pl/pl/504">Prezesa Urzędu Ochrony Danych Osobowych</a>.</p>
  </LegalPage>
</template>
