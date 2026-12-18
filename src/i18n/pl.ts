export const pl = {
  siteName: 'pycshop',
  placeholderTitle: 'pycshop — wkrótce startujemy',
  placeholderMetaDescription:
    'Krótkie serie druków 3D i archiwum projektów. Strona w przygotowaniu.',
  placeholderEyebrow: 'W przygotowaniu',
  placeholderHeading: 'Krótkie serie druków 3D i archiwum projektów.',
  placeholderLead: 'Sklep oraz portfolio powstają krok po kroku. Pierwszy drop już wkrótce.',
  nav: {
    skipToContent: 'Przejdź do treści',
    mainNavLabel: 'Nawigacja główna',
    home: 'Start',
    archive: 'Archiwum',
    about: 'O mnie',
    cart: 'Koszyk',
  },
  footer: {
    tagline: 'Autorskie, krótkie serie druków 3D.',
    legalHeading: 'Informacje',
    terms: 'Regulamin',
    privacy: 'Prywatność',
    cookies: 'Cookies',
    shipping: 'Dostawa i zwroty',
    consentPlaceholder: 'Ustawienia zgód zostaną uzupełnione przed startem sprzedaży.',
    copyrightPrefix: '© 2026',
  },
  ui: {
    close: 'Zamknij',
  },
  media: {
    playVideo: 'Odtwórz wideo',
    pauseVideo: 'Wstrzymaj wideo',
  },
  hero: {
    scrollToDrop: 'Zobacz modele w dropie',
    scrollToWaitlist: 'Dołącz do listy oczekujących',
    viewArchive: 'Zobacz archiwum',
  },
  dropStates: {
    none: {
      badge: 'Tryb portfolio',
      title: 'Aktualnie brak otwartego dropu',
      description:
        'Przygotowujemy kolejną krótką serię. Przejrzyj archiwum lub zapisz się na powiadomienie.',
      scheduleEmpty: 'Termin kolejnego dropu ogłosimy wkrótce.',
      cta: 'Powiadom o kolejnym dropie',
    },
    upcoming: {
      badge: 'Wkrótce start',
      description:
        'Modele są już widoczne do podglądu. Rezerwacja uruchomi się punktualnie o podanej godzinie.',
      opensPrefix: 'Drop otwiera się',
      closesPrefix: 'Planowane zamknięcie',
      cta: 'Sprzedaż jeszcze się nie zaczęła',
    },
    live: {
      badge: 'Drop otwarty',
      description:
        'Krótka seria jest dostępna. Wybierz wariant i sprawdź szczegóły każdego modelu.',
      opensPrefix: 'Otwarto',
      closesPrefix: 'Otwarty do',
      unitsLabel: 'szt. w edycji',
      cta: 'Zarezerwuj sztukę (kasa w M8)',
      previewNote: 'Podgląd M3: dodawanie do koszyka i rezerwacja D1 zostaną podłączone w M7/M8.',
    },
    paused: {
      badge: 'Chwilowa przerwa',
      description:
        'Sprzedaż jest chwilowo wstrzymana. Wróć za moment — koszyk i zamówienia wrócą po wznowieniu.',
      opensPrefix: 'Okno dropu',
      closesPrefix: 'Do',
      cta: 'Sprzedaż chwilowo wstrzymana',
    },
    soldOut: {
      badge: 'Wyprzedano',
      description:
        'Wszystkie sztuki z tego dropu zostały wyprzedane. Zapisz się, aby dostać info o następnym.',
      heldBadge: 'Wszystkie w koszykach',
      heldDescription:
        'Wszystkie pozostałe sztuki są chwilowo w koszykach innych osób. Sprawdź ponownie za kilka minut.',
      cta: 'Wyprzedano',
      heldCta: 'Wszystkie sztuki w rezerwacji',
    },
    closed: {
      badge: 'Zakończono',
      description: 'Ten drop został zakończony. Modele pozostają w archiwum jako część portfolio.',
      opensPrefix: 'Otwarty był',
      closesPrefix: 'Zakończono',
      cta: 'Drop zakończony',
    },
  },
  reel: {
    openGallery: 'Powiększ aktualne zdjęcie',
    openProduct: 'Zobacz stronę modelu',
    photoLabel: 'Zdjęcie',
  },
  product: {
    chapterPrefix: 'Model',
    specsHeading: 'Specyfikacja',
    variantsHeading: 'Wybierz wariant',
    editionPrefix: 'Edycja',
    maxPerOrderPrefix: 'Maks. na zamówienie',
    selectedPrefix: 'Wybrano',
    detailsLink: 'Pełna strona modelu',
    photosHeading: 'Galeria zdjęć',
    openPhotoPrefix: 'Otwórz zdjęcie',
    ofWord: 'z',
    safetyNote:
      'Dekoracja kolekcjonerska — to nie jest zabawka. Wariant z magnesem zawiera mały magnes neodymowy (trzymać z dala od małych dzieci).',
  },
  gallery: {
    close: 'Zamknij galerię',
    previous: 'Poprzednie zdjęcie',
    next: 'Następne zdjęcie',
    thumbnailsLabel: 'Miniatury zdjęć',
    counterPrefix: 'Zdjęcie',
    counterOf: 'z',
  },
  waitlistCta: {
    eyebrow: 'Lista oczekujących',
    heading: 'Nie przegap kolejnego dropu.',
    body: 'Każda seria powstaje w niewielkim, numerowanym nakładzie. Interaktywny zapis e-mail z podwójnym potwierdzeniem uruchomimy w kroku M9.',
    archiveAction: 'Przejrzyj archiwum',
    statusNote: 'Formularz zapisu będzie aktywny po wdrożeniu poczty transakcyjnej (M9).',
  },
  stockBadges: {
    inStock: 'Dostępny',
    lastPiece: 'Ostatnia sztuka',
    fewLeftPrefix: 'Zostały',
    fewLeftSuffix: 'szt.',
    held: 'Wszystkie w koszykach',
    soldOut: 'Wyprzedano',
  },
  countdown: {
    startsIn: 'Start za',
    endsIn: 'Koniec za',
    daysShort: 'd',
    hoursShort: 'g',
    minutesShort: 'm',
    secondsShort: 's',
    liveAnnounce: 'Drop został otwarty — możesz wybrać wariant.',
  },
  devStates: {
    title: 'Stany dropu (DEV) — pycshop',
    eyebrow: 'DEV · M3',
    heading: 'Przegląd wszystkich stanów dropu',
    lead: 'Widok deweloperski poza produkcją. Renderuje wszystkie 6 stanów maszyny getDropState() oraz wariant onlyHeld na danych z Dodatku C.',
    interactiveHeading: 'Podgląd VariantSelector i PhotoGrid / GalleryViewer',
  },
  breadcrumbs: {
    label: 'Ścieżka nawigacji',
    home: 'Start',
    archive: 'Archiwum',
    products: 'Produkty',
    about: 'O mnie',
  },
  productPage: {
    backToDrop: 'Wróć do dropu',
    jumpToBuyBox: 'Wybierz wariant',
    jumpToPhotos: 'Zobacz wszystkie zdjęcia',
    endedNotice: 'Ten model pochodzi z zakończonego dropu i jest prezentowany w archiwum.',
    stickyCta: 'Wybierz wariant',
  },
  archive: {
    title: 'Archiwum dropów i projektów — pycshop',
    metaDescription:
      'Zakończone serie i portfolio projektów druku 3D. Przejrzyj wcześniejsze dropy i testy materiałowe pycshop.',
    eyebrow: 'Archiwum i portfolio',
    heading: 'Zakończone dropy i wcześniejsze projekty',
    lead: 'Każda seria powstaje tylko raz w małym nakładzie. Tutaj zostają jej zdjęcia, wymiary i historia.',
    endedDropsHeading: 'Zakończone dropy',
    projectsHeading: 'Projekty i prototypy',
    endedBadge: 'Zakończono',
    emptyHeading: 'Archiwum dopiero się zapełnia',
    emptyBody:
      'Gdy zakończy się pierwszy drop lub dodamy wpisy portfolio w Sanity, pojawią się tutaj.',
    viewItem: 'Zobacz szczegóły',
    backToArchive: 'Wróć do archiwum',
    yearLabel: 'Rok',
  },
  about: {
    title: 'O mnie — pycshop',
    metaDescription:
      'Poznaj pracownię druku 3D pycshop: jak projektuję i drukuję krótkie, numerowane serie dekoracji PLA.',
    eyebrow: 'Pracownia',
    heading: 'O mnie',
    fallbackBody: [
      'Projektuję i drukuję dekoracje 3D w krótkich, limitowanych seriach. Każdy egzemplarz powstaje z matowego PLA i przechodzi kontrolę jakości warstw oraz mocowania przed wysyłką.',
      'Skupiam się na czystej formie, powtarzalnych tolerancjach pod magnesy neodymowe i małych dropach zamiast masowej produkcji.',
    ],
    craftHeading: 'Jak pracuję',
    craftItems: [
      {
        title: 'Krótkie partie',
        description:
          'Każdy drop to niewielka liczba sztuk, aby dopilnować jakości każdego wydruku.',
      },
      {
        title: 'Dopracowane detale',
        description:
          'Wielokolorowe reliefy PLA i gładkie krawędzie dostosowane do szyby oraz magnesów.',
      },
      {
        title: 'Pakowanie z Polski',
        description: 'Bezpieczne paczki przygotowywane pod wysyłkę Paczkomatem w Polsce.',
      },
    ],
    ctaDrop: 'Zobacz aktualny drop',
    ctaArchive: 'Przejrzyj archiwum',
  },
  legal: {
    noticeEyebrow: 'Wersja robocza · przed startem sprzedaży',
    draftNotice:
      'Ten adres jest zarezerwowany w strukturze serwisu. Pełna treść prawna zostanie opublikowana przed uruchomieniem płatności (bramka G3 / M14).',
    pages: {
      regulamin: {
        title: 'Regulamin — pycshop',
        description: 'Zarezerwowana strona regulaminu sklepu pycshop.',
        heading: 'Regulamin sklepu',
      },
      'polityka-prywatnosci': {
        title: 'Polityka prywatności — pycshop',
        description: 'Zarezerwowana strona polityki prywatności i RODO sklepu pycshop.',
        heading: 'Polityka prywatności',
      },
      cookies: {
        title: 'Cookies — pycshop',
        description: 'Zarezerwowana strona informacji o plikach cookies sklepu pycshop.',
        heading: 'Informacje o cookies',
      },
      'dostawa-i-zwroty': {
        title: 'Dostawa i zwroty — pycshop',
        description: 'Zarezerwowana strona informacji o dostawie i zwrotach pycshop.',
        heading: 'Dostawa i zwroty',
      },
    },
  },
  errors: {
    notFoundTitle: 'Nie znaleziono strony — pycshop',
    notFoundCode: '404',
    notFoundHeading: 'Ta strona nie istnieje lub została przeniesiona.',
    notFoundBody:
      'Sprawdź adres lub wróć na stronę główną, aby zobaczyć aktualne dropy i archiwum.',
    serverErrorTitle: 'Wystąpił błąd serwera — pycshop',
    serverErrorCode: '500',
    serverErrorHeading: 'Coś poszło nie tak po naszej stronie.',
    serverErrorBody: 'Spróbuj odświeżyć stronę za chwilę albo wróć na stronę główną.',
    backHome: 'Wróć na stronę główną',
  },
  dev: {
    componentsTitle: 'Galeria komponentów (DEV) — pycshop',
    componentsHeading: 'System projektowy i komponenty bazowe',
    componentsLead:
      'Widok deweloperski poza produkcją. Testuje paletę, kontrast WCAG 2.1 AA, polską typografię oraz zachowanie fokusu.',
    paletteSection: 'Paleta i powierzchnie',
    typographySection: 'Typografia i polskie znaki',
    polishSample: 'Zażółć gęślą jaźń — ZAŻÓŁĆ GĘŚLĄ JAŹŃ (0123456789 · 49,00 zł)',
    controlsSection: 'Przyciski, plakietki i pole formularza',
    primaryAction: 'Zarezerwuj sztukę',
    secondaryAction: 'Zobacz archiwum',
    ghostAction: 'Szczegóły',
    openDialog: 'Otwórz okno dialogowe',
    dialogTitle: 'Przykładowe okno dialogowe',
    dialogBody:
      'Natywny element <dialog> zarządza pułapką fokusu, zamknięciem klawiszem Esc oraz powrotem fokusu do przycisku otwierającego.',
    sampleInputLabel: 'Adres e-mail na listę oczekujących',
    sampleInputHint: 'Wyślemy wiadomość dopiero przed startem kolejnego dropu.',
    sampleInputPlaceholder: 'imie@domena.pl',
    revealSection: 'Sekcja Reveal (animacja wejścia)',
    revealBody:
      'Ten blok ujawnia się jednorazowo przy przewinięciu lub natychmiast przy włączonej redukcji ruchu.',
  },
} as const;
