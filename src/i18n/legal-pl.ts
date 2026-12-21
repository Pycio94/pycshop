import { LEGAL_CONSENT_VERSION } from '../lib/domain/legal';

export interface LegalTable {
  caption: string;
  headers: readonly string[];
  rows: readonly (readonly string[])[];
}

export interface LegalSection {
  id: string;
  heading: string;
  paragraphs?: readonly string[];
  items?: readonly string[];
  table?: LegalTable;
  copyBlock?: {
    title: string;
    body: string;
  };
}

export interface LegalDocument {
  title: string;
  description: string;
  heading: string;
  lead: string;
  updatedAt: string;
  sections: readonly LegalSection[];
}

export type LegalSlug = 'regulamin' | 'polityka-prywatnosci' | 'cookies' | 'dostawa-i-zwroty';

export const legalMeta = {
  version: LEGAL_CONSENT_VERSION,
  versionLabel: `Wersja dokumentu: ${LEGAL_CONSENT_VERSION}`,
  tocHeading: 'Spis treści',
  sellerNoticeTitle: 'Szablon prawny do uzupełnienia przed startem sprzedaży (M19)',
  sellerNoticeBody:
    'Poniższy dokument stanowi kompletny szablon techniczny zgodny z polskimi wymogami e-commerce (wersja 2026-12-21-v1). Przed uruchomieniem prawdziwej sprzedaży uzupełnij pola oznaczone jako [UZUPEŁNIJ: ...] danymi swojej JDG i skonsultuj treść z prawnikiem lub księgowym.',
  relatedHeading: 'Pozostałe dokumenty',
} as const;

export const legalDocuments: Record<LegalSlug, LegalDocument> = {
  regulamin: {
    title: 'Regulamin sklepu — pycshop',
    description:
      'Regulamin sprzedaży limitowanych serii druków 3D w sklepie pycshop: płatności, dostawa, 14-dniowe odstąpienie, reklamacje i bezpieczeństwo GPSR.',
    heading: 'Regulamin sklepu pycshop',
    lead: 'Zasady składania zamówień w krótkich, limitowanych seriach (dropach), realizacji płatności, dostawy w Polsce, odstąpienia od umowy oraz składania reklamacji.',
    updatedAt: LEGAL_CONSENT_VERSION,
    sections: [
      {
        id: 'postanowienia-ogolne',
        heading: '1. Postanowienia ogólne i dane Sprzedawcy',
        paragraphs: [
          'Sklep internetowy pycshop prowadzi sprzedaż detaliczną autorskich oraz licencjonowanych dekoracji drukowanych w technologii 3D (PLA) wyłącznie na terytorium Rzeczypospolitej Polskiej.',
          'Sprzedawca / Administrator: [UZUPEŁNIJ: pełna nazwa JDG, imię i nazwisko], adres rejestracyjny: [UZUPEŁNIJ: ulica, kod pocztowy, miejscowość], NIP: [UZUPEŁNIJ: NIP], REGON: [UZUPEŁNIJ: REGON — opcjonalnie], adres e-mail do kontaktu i reklamacji: [UZUPEŁNIJ: kontakt@twojadomena.pl].',
          'Sprzedawca jest czynnym podatnikiem podatku VAT (JDG). Komunikacja ze Sprzedawcą odbywa się drogą elektroniczną bez dodatkowych opłat.',
        ],
      },
      {
        id: 'charakter-sprzedazy',
        heading: '2. Sprzedaż w modelu dropów i rezerwacja w koszyku',
        paragraphs: [
          'Produkty oferowane są w krótkich, limitowanych seriach („dropach”) o z góry określonej liczbie sztuk oraz oknie czasowym sprzedaży.',
          'Wiążącym czasem otwarcia i zamknięcia dropu oraz trwania rezerwacji jest wyłącznie czas serwera (UTC, prezentowany w strefie Europe/Warsaw).',
        ],
        items: [
          'Dodanie produktu do koszyka nie rezerwuje stanu magazynowego.',
          'Kliknięcie „Przejdź do kasy” tworzy tymczasową rezerwację na 10 minut (jedną aktywną rezerwację na sesję).',
          'Przy przekierowaniu do zewnętrznego operatora płatności (Stripe) rezerwacja może zostać jednorazowo wydłużona, aby umożliwić dokończenie płatności.',
          'Nieopłacone zamówienia po wygaśnięciu rezerwacji są automatycznie anulowane, a sztuki wracają do puli.',
        ],
      },
      {
        id: 'ceny-vat-faktury',
        heading: '3. Ceny, VAT, Omnibus i dowody zakupu',
        paragraphs: [
          'Wszystkie ceny prezentowane w sklepie są cenami brutto w złotych polskich (PLN) i zawierają obowiązujący podatek VAT. Do ceny produktów doliczany jest koszt wybranej metody dostawy widoczny przed złożeniem zamówienia.',
          'W przypadku obniżenia ceny danego produktu Sprzedawca uwidacznia obok ceny promocyjnej także najniższą cenę tego produktu, jaka obowiązywała w okresie 30 dni przed wprowadzeniem obniżki (zasada Omnibus).',
          'Dla zamówień konsumenckich wystawiany jest paragon / dowód zakupu. Jeżeli potrzebujesz faktury VAT, napisz po złożeniu zamówienia na adres [UZUPEŁNIJ: kontakt@twojadomena.pl], podając numer zamówienia (np. PYC-2026-0001) oraz dane firmy i NIP — faktura zostanie wystawiona ręcznie w systemie księgowym.',
        ],
      },
      {
        id: 'skladanie-zamowienia-platnosc',
        heading: '4. Składanie zamówienia i obowiązek zapłaty',
        paragraphs: [
          'Do złożenia zamówienia wymagane jest podanie poprawnych danych kontaktowych i dostawy, zaznaczenie nieoznaczonego domyślnie pola akceptacji Regulaminu oraz Polityki prywatności, a następnie kliknięcie przycisku „Zamawiam z obowiązkiem zapłaty”.',
          'Kliknięcie przycisku „Zamawiam z obowiązkiem zapłaty” oznacza złożenie wiążącej oferty zawarcia umowy sprzedaży na odległość i pociąga za sobą obowiązek zapłaty (art. 17 ust. 3 ustawy o prawach konsumenta).',
          'Płatności obsługuje Stripe Payments Europe Ltd. za pośrednictwem bezpiecznej strony Stripe Checkout (dostępne metody zależnie od konfiguracji: BLIK, karta płatnicza, Apple Pay, Google Pay, Przelewy24). Sklep nie przechowuje danych kart płatniczych.',
        ],
      },
      {
        id: 'dostawa',
        heading: '5. Dostawa na terenie Polski',
        paragraphs: [
          'Wysyłka realizowana jest wyłącznie na terenie Polski za pośrednictwem InPost Paczkomat 24/7 oraz kuriera pod wskazany adres. Aktualny cennik gabarytów XS, A, B i C oraz zasada darmowego Paczkomatu od 200,00 zł znajdują się na stronie Dostawa i zwroty (/dostawa-i-zwroty).',
          'Standardowy czas nadania przesyłki wynosi 1–3 dni robocze od zaksięgowania płatności. Po nadaniu kupujący otrzymuje e-mail z numerem śledzenia InPost.',
        ],
      },
      {
        id: 'odstapienie',
        heading: '6. Prawo odstąpienia od umowy (14 dni)',
        paragraphs: [
          'Konsument oraz przedsiębiorca na prawach konsumenta może odstąpić od umowy zawartej na odległość bez podawania przyczyny w terminie 14 dni kalendarzowych od dnia objęcia rzeczy w posiadanie (ustawa z dnia 30 maja 2014 r. o prawach konsumenta).',
          'Aby skorzystać z prawa odstąpienia, należy poinformować Sprzedawcę w drodze jednoznacznego oświadczenia (np. e-mailem na [UZUPEŁNIJ: kontakt@twojadomena.pl]), korzystając z gotowego wzoru formularza dostępnego na stronie /dostawa-i-zwroty.',
          'Sprzedawca zwraca wszystkie otrzymane płatności (w tym koszt najtańszego zwykłego sposobu dostawy oferowanego w sklepie) nie później niż w terminie 14 dni od dnia otrzymania oświadczenia, z możliwością wstrzymania się do czasu otrzymania zwracanej rzeczy lub dowodu jej odesłania. Bezpośrednie koszty zwrotu rzeczy ponosi kupujący.',
        ],
      },
      {
        id: 'reklamacje-spory',
        heading: '7. Reklamacje (niezgodność towaru z umową) i spory',
        paragraphs: [
          'Sprzedawca odpowiada wobec konsumenta za brak zgodności towaru z umową istniejący w chwili jego dostarczenia i ujawniony w ciągu 2 lat od tej chwili (rozdział 5a ustawy o prawach konsumenta).',
          'Reklamacje można zgłaszać e-mailem na adres [UZUPEŁNIJ: kontakt@twojadomena.pl], podając numer zamówienia, opis wady oraz opcjonalnie zdjęcia ułatwiające weryfikację. Sprzedawca odpowiada na reklamację w terminie 14 dni kalendarzowych.',
          'Konsument może skorzystać z pozasądowych sposobów rozpatrywania reklamacji i dochodzenia roszczeń, m.in. pomocy powiatowego (miejskiego) rzecznika konsumentów, Wojewódzkiego Inspektoratu Inspekcji Handlowej (WIIH) lub stałych polubownych sądów konsumenckich.',
        ],
      },
      {
        id: 'bezpieczenstwo-gpsr',
        heading: '8. Bezpieczeństwo produktów (GPSR) i licencje',
        paragraphs: [
          'Zgodnie z rozporządzeniem UE 2023/988 (GPSR) wszystkie wydruki 3D oferowane w sklepie są przedmiotami dekoracyjnymi — nie są zabawkami i nie są przeznaczone dla dzieci poniżej 3. roku życia.',
          'Elementy drukowane z bioplastiku PLA mogą ulec trwałemu odkształceniu w temperaturze powyżej 55°C (nie należy umieszczać ich na rozgrzanych grzejnikach, w samochodzie w pełnym słońcu ani myć w zmywarce).',
          'Warianty wyposażone w magnes neodymowy (10 × 2 mm) zawierają małe, silne magnesy — w przypadku połknięcia stanowią poważne zagrożenie dla zdrowia. Należy przechowywać je poza zasięgiem małych dzieci i zwierząt.',
          'Autorskie i licencjonowane projekty sprzedawane w sklepie posiadają odpowiednie prawa lub licencje komercyjne uprawniające do sprzedaży fizycznych wydruków 3D [UZUPEŁNIJ: szczegóły licencji/twórców, jeśli dotyczy modeli zewnętrznych].',
        ],
      },
      {
        id: 'postanowienia-koncowe',
        heading: '9. Postanowienia końcowe',
        paragraphs: [
          'W sprawach nieuregulowanych niniejszym Regulaminem stosuje się przepisy prawa polskiego, w szczególności Kodeksu cywilnego oraz ustawy o prawach konsumenta.',
          'Zmiany Regulaminu nie naruszają praw nabytych w ramach zamówień złożonych przed wejściem zmian w życie. Aktualna wersja Regulaminu jest zapisywana przy każdym zamówieniu (wersja: 2026-12-21-v1).',
        ],
      },
    ],
  },
  'polityka-prywatnosci': {
    title: 'Polityka prywatności (RODO) — pycshop',
    description:
      'Informacja o przetwarzaniu danych osobowych w sklepie pycshop: cele, podstawy prawne, lista procesorów, okresy retencji i prawa użytkownika.',
    heading: 'Polityka prywatności (RODO)',
    lead: 'Przetwarzamy wyłącznie minimum danych niezbędnych do obsługi Twojego zamówienia, zabezpieczenia limitowanych dropów oraz opcjonalnych powiadomień e-mail.',
    updatedAt: LEGAL_CONSENT_VERSION,
    sections: [
      {
        id: 'administrator',
        heading: '1. Administrator danych osobowych',
        paragraphs: [
          'Administratorem danych osobowych w rozumieniu RODO jest [UZUPEŁNIJ: pełna nazwa JDG, imię i nazwisko], [UZUPEŁNIJ: adres rejestracyjny], NIP: [UZUPEŁNIJ: NIP].',
          'W sprawach ochrony danych osobowych oraz realizacji swoich praw możesz skontaktować się pod adresem e-mail: [UZUPEŁNIJ: kontakt@twojadomena.pl].',
        ],
      },
      {
        id: 'zakres-danych',
        heading: '2. Zakres przetwarzanych danych i minimalizacja',
        paragraphs: [
          'Sklep nie wymaga zakładania konta użytkownika i nie stosuje profilowania marketingowego ani analitycznego.',
        ],
        items: [
          'Zamówienie: imię i nazwisko, adres e-mail, numer telefonu (do powiadomień InPost), kod Paczkomatu lub adres dostawy, historia statusów oraz wersja zaakceptowanego regulaminu.',
          'Lista oczekujących: adres e-mail, status potwierdzenia (double opt-in), źródło zapisu oraz wersja zgody.',
          'Bezpieczeństwo: adres IP jest zapisywany wyłącznie jako solony, jednokierunkowy skrót kryptograficzny (HMAC) na potrzeby limitów zapytań i ochrony przed botami.',
          'Logi techniczne: nie zapisują imion, nazwisk, adresów e-mail, telefonów ani adresów pocztowych kupujących.',
        ],
      },
      {
        id: 'cele-podstawy',
        heading: '3. Cele i podstawy prawne przetwarzania',
        items: [
          'Realizacja zamówienia, dostawy i obsługa zwrotów/reklamacji — art. 6 ust. 1 lit. b RODO (niezbędność do wykonania umowy).',
          'Obowiązki podatkowe, rachunkowe i przechowywanie dokumentacji księgowej — art. 6 ust. 1 lit. c RODO (obowiązek prawny).',
          'Ochrona przed botami, nadużyciami oraz dochodzenie lub obrona przed roszczeniami — art. 6 ust. 1 lit. f RODO (prawnie uzasadniony interes administratora).',
          'Powiadomienia o starcie nowych dropów (lista oczekujących) — art. 6 ust. 1 lit. a RODO (dobrowolna zgoda z podwójnym potwierdzeniem double opt-in i prawem wypisu w dowolnym momencie).',
        ],
      },
      {
        id: 'procesorzy',
        heading: '4. Odbiorcy danych i podmioty przetwarzające',
        paragraphs: [
          'Dane powierzane są wyłącznie sprawdzonym dostawcom technicznym i operacyjnym w zakresie niezbędnym do świadczenia usług:',
        ],
        table: {
          caption: 'Lista podmiotów przetwarzających i odbiorców danych',
          headers: ['Podmiot', 'Rola', 'Region / transfer'],
          rows: [
            [
              'Cloudflare, Inc.',
              'Hosting aplikacji (Workers), baza D1, ochrona Turnstile',
              'UE (baza D1) / globalny edge',
            ],
            [
              'Stripe Payments Europe Ltd.',
              'Obsługa płatności online (Checkout, zwroty)',
              'UE (Irlandia)',
            ],
            [
              'InPost sp. z o.o.',
              'Dostawa przesyłek i mapa Paczkomatów (Geowidget)',
              'Polska / UE',
            ],
            [
              'Resend, Inc.',
              'Wysyłka e-maili transakcyjnych i alertów dropów',
              'USA (metadane wysyłki na podstawie standardowych klauzul umownych UE / SCCs)',
            ],
            [
              'Sentry (Functional Software)',
              'Diagnostyka błędów serwerowych (bez PII w logach)',
              'UE (Niemcy)',
            ],
            ['Sanity AS', 'System CMS treści statycznych (bez danych kupujących)', 'UE (Belgia)'],
            [
              'GitHub, Inc.',
              'Repozytorium kodu i wdrożenia CI (bez danych kupujących)',
              'USA / UE',
            ],
          ],
        },
      },
      {
        id: 'retencja',
        heading: '5. Okresy przechowywania danych (automatyczna retencja)',
        paragraphs: [
          'Okresy przechowywania są egzekwowane automatycznie każdego dnia o 03:00 UTC. Anonimizacja starych zamówień zachowuje wyłącznie zagregowane dane księgowe i ilościowe bez możliwości identyfikacji kupującego.',
        ],
        table: {
          caption: 'Automatyczny harmonogram retencji danych',
          headers: ['Kategoria danych', 'Okres', 'Działanie po upływie okresu'],
          rows: [
            [
              'Zakończone zamówienia (dane kupującego)',
              '6 lat (2190 dni)',
              'Anonimizacja PII w miejscu',
            ],
            ['Niepowiązane wygasłe/zwolnione rezerwacje', '30 dni', 'Trwałe usunięcie'],
            ['Wysłane wiadomości (kolejka e-mail)', '30 dni', 'Trwałe usunięcie'],
            ['Błędne wiadomości (dead-letter)', '90 dni', 'Trwałe usunięcie'],
            ['Niepotwierdzone zapisy na listę oczekujących', '7 dni', 'Trwałe usunięcie'],
            ['Wypisane adresy z listy oczekujących', '30 dni', 'Trwałe usunięcie'],
            ['Zdarzenia webhooków płatności', '180 dni', 'Trwałe usunięcie'],
            ['Dziennik audytu', '2 lata (730 dni)', 'Trwałe usunięcie'],
          ],
        },
      },
      {
        id: 'prawa-uzytkownika',
        heading: '6. Twoje prawa',
        paragraphs: [
          'Przysługuje Ci prawo dostępu do danych, ich sprostowania, usunięcia (o ile nie sprzeciwiają się temu obowiązki podatkowe), ograniczenia przetwarzania, przenoszenia danych, wniesienia sprzeciwu wobec przetwarzania opartego na uzasadnionym interesie oraz cofnięcia zgody na listę oczekujących w dowolnym momencie.',
          'Masz również prawo złożyć skargę do organu nadzorczego: Prezesa Urzędu Ochrony Danych Osobowych (ul. Stawki 2, 00-193 Warszawa, uodo.gov.pl).',
        ],
      },
    ],
  },
  cookies: {
    title: 'Informacje o plikach cookies — pycshop',
    description:
      'Sklep pycshop w wersji v1 korzysta wyłącznie z niezbędnych mechanizmów przeglądarkowych — bez cookies analitycznych, reklamowych i śledzących.',
    heading: 'Informacje o plikach cookies i pamięci przeglądarki',
    lead: 'W wersji v1 sklep działa bez narzędzi analitycznych i bez reklamowych skryptów śledzących. Wykorzystujemy wyłącznie mechanizmy ściśle niezbędne do działania koszyka, rezerwacji i bezpieczeństwa.',
    updatedAt: LEGAL_CONSENT_VERSION,
    sections: [
      {
        id: 'brak-sledzenia',
        heading: '1. Brak cookies śledzących i brak zbędnego banera zgody',
        paragraphs: [
          'Nie uruchamiamy w sklepie Google Analytics, Cloudflare Web Analytics, pikseli reklamowych ani skryptów śledzących zachowanie użytkowników między witrynami.',
          'Ponieważ stosujemy wyłącznie niezbędne pliki cookie i lokalną pamięć przeglądarki wymagane do dostarczenia usługi zamówionej przez użytkownika, nie wyświetlamy wyskakującego okna zgody na cookies.',
        ],
      },
      {
        id: 'wykaz-mechanizmow',
        heading: '2. Wykaz wykorzystywanych mechanizmów',
        table: {
          caption: 'Pliki cookies i inne mechanizmy przeglądarkowe',
          headers: ['Nazwa / usługa', 'Typ i trwałość', 'Cel (ściśle niezbędny)'],
          rows: [
            [
              '__Host-sid',
              'Cookie HttpOnly, Secure, SameSite=Lax (sesyjne)',
              'Losowy identyfikator sesji wymagany do utrzymania 10-minutowej rezerwacji koszyka w bazie D1. Brak danych osobowych i śledzenia.',
            ],
            [
              'cart:v1',
              'localStorage przeglądarki (do wyczyszczenia lub złożenia zamówienia)',
              'Zapamiętanie wybranych wariantów w koszyku po odświeżeniu strony. Ceny są zawsze weryfikowane na serwerze.',
            ],
            [
              'Cloudflare Turnstile',
              'Skrypt zewnętrzny (tylko przy rezerwacji i zapisie na listę)',
              'Weryfikacja antybotowa chroniąca limitowane serie i formularz zapisu przed automatycznym spamem.',
            ],
            [
              'InPost Geowidget',
              'Skrypt zewnętrzny (tylko na /kasa po otwarciu mapy)',
              'Wyświetlenie interaktywnej mapy Paczkomatów InPost na żądanie kupującego.',
            ],
          ],
        },
      },
      {
        id: 'zarzadzanie',
        heading: '3. Zarządzanie ustawieniami przeglądarki',
        paragraphs: [
          'Możesz w dowolnym momencie usunąć pliki cookie oraz wyczyścić dane witryn (localStorage) w ustawieniach prywatności swojej przeglądarki.',
          'Zablokowanie pliku __Host-sid uniemożliwi utworzenie rezerwacji oraz sfinalizowanie zamówienia w kasie, jednak przeglądanie katalogu i archiwum pozostanie w pełni dostępne.',
        ],
      },
    ],
  },
  'dostawa-i-zwroty': {
    title: 'Dostawa i zwroty — pycshop',
    description:
      'Cennik dostawy InPost (XS, A, B, C), darmowy Paczkomat od 200,00 zł, zasady 14-dniowego zwrotu, reklamacji i gotowy wzór formularza odstąpienia.',
    heading: 'Dostawa, zwroty i reklamacje',
    lead: 'Wszystkie przesyłki nadajemy z Polski za pośrednictwem InPost. Masz 14 dni na odstąpienie od umowy oraz 2 lata ustawowej rękojmi za niezgodność towaru z umową.',
    updatedAt: LEGAL_CONSENT_VERSION,
    sections: [
      {
        id: 'cennik-inpost',
        heading: '1. Metody i koszty dostawy (Polska, ceny brutto)',
        paragraphs: [
          'Gabaryt przesyłki jest wyliczany automatycznie przez serwer na podstawie największego produktu w koszyku oraz łącznej wagi. Przy zamówieniach o wartości produktów od 200,00 zł dostawa InPost Paczkomat 24/7 jest bezpłatna.',
        ],
        table: {
          caption: 'Cennik dostawy InPost w sklepie pycshop',
          headers: ['Gabaryt i limity', 'Paczkomat 24/7', 'Kurier pod adres'],
          rows: [
            ['Mini XS (4 × 23 × 40 cm, do 3 kg)', '11,99 zł', '14,99 zł'],
            ['Gabaryt A (8 × 38 × 64 cm, do 25 kg)', '16,99 zł', '19,99 zł'],
            ['Gabaryt B (19 × 38 × 64 cm, do 25 kg)', '18,99 zł', '22,99 zł'],
            ['Gabaryt C (41 × 38 × 64 cm, do 25 kg)', '20,99 zł', '25,99 zł'],
            ['Zamówienie od 200,00 zł', '0,00 zł (Gratis)', 'wg gabarytu'],
          ],
        },
      },
      {
        id: 'czas-realizacji',
        heading: '2. Czas realizacji i pakowanie',
        paragraphs: [
          'Zamówienia są bezpiecznie pakowane i nadawane zazwyczaj w ciągu 1–3 dni roboczych od potwierdzenia płatności przez Stripe.',
          'Po nadaniu przesyłki otrzymasz wiadomość e-mail z numerem paczki oraz linkiem do śledzenia w systemie InPost (dostępnym także na stronie statusu zamówienia).',
        ],
      },
      {
        id: 'zwroty-14-dni',
        heading: '3. Zwrot — odstąpienie od umowy w ciągu 14 dni',
        items: [
          'Wyślij oświadczenie o odstąpieniu od umowy (np. korzystając z poniższego wzoru) na adres e-mail: [UZUPEŁNIJ: kontakt@twojadomena.pl] w ciągu 14 dni od otrzymania przesyłki.',
          'Odeślij bezpiecznie zapakowany produkt w ciągu 14 dni od złożenia oświadczenia na adres: [UZUPEŁNIJ: nazwa JDG, ulica i numer, kod pocztowy, miejscowość — lub kod zwrotu Paczkomat po uzgodnieniu].',
          'Koszt odesłania przesyłki ponosi kupujący. Środki zwrócimy niezwłocznie (nie później niż w ciągu 14 dni) tą samą metodą płatności, której użyto podczas zakupu.',
        ],
      },
      {
        id: 'reklamacje',
        heading: '4. Reklamacje (2-letnia odpowiedzialność ustawowa)',
        paragraphs: [
          'Jeżeli produkt dotarł uszkodzony lub ma wadę (niezgodność towaru z umową), napisz na adres [UZUPEŁNIJ: kontakt@twojadomena.pl], podając numer zamówienia, krótki opis problemu i zdjęcia.',
          'Na reklamację odpowiadamy w terminie 14 dni kalendarzowych. Odpowiedzialność ustawowa za zgodność towaru z umową trwa 2 lata od dnia dostarczenia.',
        ],
      },
      {
        id: 'wzor-formularza',
        heading: '5. Wzór formularza odstąpienia od umowy',
        paragraphs: [
          'Poniższy formularz należy wypełnić i odesłać tylko w przypadku chęci odstąpienia od umowy. Nie jest on obowiązkowy — wystarczy równoważne, jednoznaczne oświadczenie wysłane e-mailem.',
        ],
        copyBlock: {
          title: 'Wzór formularza odstąpienia od umowy (skopiuj i wyślij e-mailem)',
          body: `Adresat: [UZUPEŁNIJ: pełna nazwa JDG, adres, e-mail: kontakt@twojadomena.pl]

Ja/My(*) niniejszym informuję/informujemy(*) o moim/naszym odstąpieniu od umowy sprzedaży następujących rzeczy(*):
- Numer zamówienia: _______________________
- Nazwa produktu i wariant: _______________________
- Data zawarcia umowy(*) / odbioru(*): _______________________
- Imię i nazwisko konsumenta(-ów): _______________________
- Adres konsumenta(-ów) / e-mail: _______________________
- Data: _______________________

(*) Niepotrzebne skreślić.`,
        },
      },
    ],
  },
};
