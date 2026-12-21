const DEMO_LQIP =
  'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 5"><rect width="4" height="5" fill="%23e2e7f2"/></svg>';

function makePhoto(
  key: string,
  url: string,
  alt: string,
  caption?: string,
  dominantColor = '#E2E7F2',
) {
  return {
    key,
    asset: {
      _id: `demo-${key}`,
      url,
      width: 2400,
      height: 3000,
      lqip: DEMO_LQIP,
      dominantColor,
    },
    alt,
    ...(caption ? { caption } : {}),
    isDecorative: false,
  };
}

export const APPENDIX_C_RAW_CATALOG = {
  siteSettings: {
    brandName: 'pycshop',
    heroEyebrow: 'Edycja limitowana · PLA',
    heroHeadline: 'Rzeźby i reliefy 3D w krótkich, numerowanych seriach.',
    heroLead:
      'Wielokolorowe dekoracje na okno, lodówkę i ścianę drukowane w małych partiach — gotowe do wysyłki z Polski.',
    heroCoverPhoto: makePhoto(
      'hero-cover',
      '/images/demo/hero-cover.svg',
      'Relief Mikołaj Crash zamontowany na jasnym tle jako okładka pierwszego dropu.',
      'Drop #01 — Świąteczny Crash',
    ),
    seoDefaultTitle: 'pycshop — autorskie druki 3D w krótkich seriach',
    seoDefaultDescription:
      'Portfolio druków 3D oraz minimalistyczny sklep dropowy z krótkimi, limitowanymi seriami dekoracji PLA.',
  },
  drops: [
    {
      id: 'drop-01-swiateczny-crash',
      number: 1,
      title: 'Drop #01 — Świąteczny Crash',
      slug: 'drop-01-swiateczny-crash',
      opensAt: '2026-12-20T17:00:00Z',
      closesAt: '2026-12-27T21:00:00Z',
      announceAt: '2026-12-20T16:45:00Z',
      maxItemsPerOrder: 3,
      holdMinutes: 10,
      isArchived: false,
    },
    {
      id: 'drop-00-jesienny-crash',
      number: 0,
      title: 'Drop #00 — Jesienny Crash',
      slug: 'drop-00-jesienny-crash',
      opensAt: '2026-10-25T16:00:00Z',
      closesAt: '2026-11-01T20:00:00Z',
      announceAt: '2026-10-25T15:45:00Z',
      maxItemsPerOrder: 3,
      holdMinutes: 10,
      isArchived: true,
    },
  ],
  products: [
    {
      id: 'prod-mikolaj-crash',
      dropId: 'drop-01-swiateczny-crash',
      title: 'Mikołaj',
      slug: 'mikolaj-crash',
      position: 1,
      shortStory:
        'Płaski wielokolorowy relief PLA z pełnogłęboką czarną ramką pękającej szyby. Wariant z magnesem 10×2 mm pasuje na lodówkę, a gładki tył trzyma się szyby na lekkie kropki klejowe.',
      specs: [
        { label: 'Materiał', value: 'Matowe PLA wielokolorowe (warstwa 0,2 mm)' },
        { label: 'Wymiary', value: '122×122 mm lub XL 183×183 mm' },
        { label: 'Mocowanie', value: 'Magnes 10×2 mm lub gładki tył na okno' },
      ],
      photos: [
        makePhoto(
          'mikolaj-hero',
          '/images/demo/mikolaj.svg',
          'Relief Mikołaj Crash na szybie z efektem czarnych pęknięć.',
          'Widok główny z kontrastową ramką pęknięcia.',
        ),
        makePhoto(
          'mikolaj-back',
          '/images/demo/mikolaj.svg',
          'Tył reliefu Mikołaj Crash pokazujący gniazdo magnesu 10×2 mm vs gładką powierzchnię.',
          'Wariant na lodówkę z wklejonym magnesem vs gładki tył na okno.',
        ),
      ],
      videos: [],
      variants: [
        {
          key: 'std-mag',
          sku: 'D01-MIKOLAJ-STD-MAG',
          label: 'Standard (122×122 mm) · Magnes 10×2 mm',
          pricePln: 49,
          editionSize: 4,
          maxPerOrder: 1,
          parcelSize: 'A',
          weightG: 45,
          linkedPhotoKey: 'mikolaj-hero',
          isActive: true,
        },
        {
          key: 'std-okno',
          sku: 'D01-MIKOLAJ-STD-OKNO',
          label: 'Standard (122×122 mm) · Na okno (gładki tył)',
          pricePln: 45,
          editionSize: 3,
          maxPerOrder: 1,
          parcelSize: 'A',
          weightG: 42,
          linkedPhotoKey: 'mikolaj-back',
          isActive: true,
        },
        {
          key: 'xl-okno',
          sku: 'D01-MIKOLAJ-XL-OKNO',
          label: 'XL 150% (183×183 mm) · Na okno (gładki tył)',
          pricePln: 79,
          editionSize: 2,
          maxPerOrder: 1,
          parcelSize: 'A',
          weightG: 95,
          linkedPhotoKey: 'mikolaj-hero',
          isActive: true,
        },
      ],
    },
    {
      id: 'prod-renifer-crash',
      dropId: 'drop-01-swiateczny-crash',
      title: 'Renifer',
      slug: 'renifer-crash',
      position: 2,
      shortStory:
        'Komediowy relief renifera z czerwonym nosem i pełną obwódką pękniętego szkła. Lekka konstrukcja poniżej 15 mm grubości mieści się bezpiecznie w paczce gabarytu A.',
      specs: [
        { label: 'Materiał', value: 'Matowe PLA wielokolorowe' },
        { label: 'Wymiary', value: '105×112 mm' },
        { label: 'Mocowanie', value: 'Magnes 10×2 mm lub gładki tył na okno' },
      ],
      photos: [
        makePhoto(
          'renifer-hero',
          '/images/demo/renifer.svg',
          'Relief Renifer Crash w kolorze brązowo-czerwonym na jasnym tle.',
          'Zbliżenie na górne warstwy matowego PLA.',
        ),
        makePhoto(
          'renifer-scale',
          '/images/demo/renifer.svg',
          'Relief Renifer Crash w proporcjach 105×112 mm.',
          'Skala i grubość poniżej 15 mm.',
        ),
      ],
      videos: [],
      variants: [
        {
          key: 'std-mag',
          sku: 'D01-RENIFER-STD-MAG',
          label: 'Standard (105×112 mm) · Magnes 10×2 mm',
          pricePln: 45,
          editionSize: 4,
          maxPerOrder: 2,
          parcelSize: 'A',
          weightG: 38,
          linkedPhotoKey: 'renifer-hero',
          isActive: true,
        },
        {
          key: 'std-okno',
          sku: 'D01-RENIFER-STD-OKNO',
          label: 'Standard (105×112 mm) · Na okno (gładki tył)',
          pricePln: 42,
          editionSize: 3,
          maxPerOrder: 2,
          parcelSize: 'A',
          weightG: 35,
          linkedPhotoKey: 'renifer-scale',
          isActive: true,
        },
      ],
    },
    {
      id: 'prod-sanie-crash',
      dropId: 'drop-01-swiateczny-crash',
      title: 'Sanie',
      slug: 'sanie-crash',
      position: 3,
      shortStory:
        'Dynamiczna sylwetka sań z detalami w kolorze złotym i głęboką czarną krawędzią. Projekt zoptymalizowany pod czysty wydruk bez zbędnych podpór.',
      specs: [
        { label: 'Materiał', value: 'PLA czerwone, złote i czarne' },
        { label: 'Wymiary', value: '122×98 mm' },
        { label: 'Mocowanie', value: 'Magnes 10×2 mm' },
      ],
      photos: [
        makePhoto(
          'sanie-hero',
          '/images/demo/sanie.svg',
          'Relief Sanie Crash ze złotymi płozami i czarną ramką pęknięcia.',
          'Wersja z wklejonym magnesem neodymowym.',
        ),
      ],
      videos: [],
      variants: [
        {
          key: 'std-mag',
          sku: 'D01-SANIE-STD-MAG',
          label: 'Standard (122×98 mm) · Magnes 10×2 mm',
          pricePln: 49,
          editionSize: 3,
          maxPerOrder: 1,
          parcelSize: 'A',
          weightG: 40,
          linkedPhotoKey: 'sanie-hero',
          isActive: true,
        },
      ],
    },
    {
      id: 'prod-prezent-crash',
      dropId: 'drop-01-swiateczny-crash',
      title: 'Prezent',
      slug: 'prezent-crash',
      position: 4,
      shortStory:
        'Kompaktowy akcent 63×62 mm uzupełniający świąteczną scenę na lodówce lub szybie. Dostępny w dwóch zestawieniach kolorystycznych ze złotą wstążką.',
      specs: [
        { label: 'Materiał', value: 'PLA wielokolorowe ze złotą wstążką' },
        { label: 'Wymiary', value: '63×62 mm' },
        { label: 'Mocowanie', value: 'Magnes 10×2 mm' },
      ],
      photos: [
        makePhoto(
          'prezent-czerw',
          '/images/demo/prezent.svg',
          'Kompaktowy relief Prezent Crash w kolorze czerwono-złotym.',
          'Wariant czerwony ze złotą wstążką.',
        ),
        makePhoto(
          'prezent-nieb',
          '/images/demo/prezent.svg',
          'Kompaktowy relief Prezent Crash w kolorze niebiesko-złotym.',
          'Wariant niebieski ze złotą wstążką.',
        ),
      ],
      videos: [],
      variants: [
        {
          key: 'czerw',
          sku: 'D01-PREZENT-CZERW',
          label: 'Standard (63×62 mm) · Czerwony ze złotym · Magnes',
          pricePln: 29,
          editionSize: 3,
          maxPerOrder: 2,
          parcelSize: 'XS',
          weightG: 35,
          linkedPhotoKey: 'prezent-czerw',
          isActive: true,
        },
        {
          key: 'nieb',
          sku: 'D01-PREZENT-NIEB',
          label: 'Standard (63×62 mm) · Niebieski ze złotym · Magnes',
          pricePln: 29,
          editionSize: 2,
          maxPerOrder: 2,
          parcelSize: 'XS',
          weightG: 35,
          linkedPhotoKey: 'prezent-nieb',
          isActive: true,
        },
      ],
    },
    {
      id: 'prod-dynia-crash',
      dropId: 'drop-00-jesienny-crash',
      title: 'Dynia Crash',
      slug: 'dynia-crash',
      position: 1,
      shortStory: 'Archiwalny relief z edycji jesiennej (zakończonej).',
      specs: [{ label: 'Wymiary', value: '115×110 mm' }],
      photos: [
        makePhoto(
          'dynia-hero',
          '/images/demo/archive-project.svg',
          'Archiwalny relief Dynia Crash z Dropu #00.',
        ),
      ],
      videos: [],
      variants: [
        {
          key: 'std-mag',
          sku: 'D00-DYNIA-STD-MAG',
          label: 'Standard · Magnes 10×2 mm',
          pricePln: 45,
          editionSize: 6,
          maxPerOrder: 1,
          parcelSize: 'A',
          weightG: 40,
          isActive: false,
        },
      ],
    },
    {
      id: 'prod-duch-crash',
      dropId: 'drop-00-jesienny-crash',
      title: 'Duch Crash',
      slug: 'duch-crash',
      position: 2,
      shortStory: 'Archiwalny relief okienny z edycji jesiennej (zakończonej).',
      specs: [{ label: 'Wymiary', value: '110×120 mm' }],
      photos: [
        makePhoto(
          'duch-hero',
          '/images/demo/archive-project.svg',
          'Archiwalny relief Duch Crash z Dropu #00.',
        ),
      ],
      videos: [],
      variants: [
        {
          key: 'std-okno',
          sku: 'D00-DUCH-STD-OKNO',
          label: 'Standard · Na okno (gładki tył)',
          pricePln: 42,
          editionSize: 5,
          maxPerOrder: 1,
          parcelSize: 'A',
          weightG: 36,
          isActive: false,
        },
      ],
    },
  ],
  projects: [
    {
      id: 'proj-studium-swiatla',
      title: 'Studium światła okiennego',
      slug: 'studium-swiatla-okiennego',
      year: 2025,
      summary:
        'Testy wielokolorowego PLA i czarnych krawędzi pęknięcia na szkle mlecznym oraz przezroczystym.',
      photos: [
        makePhoto(
          'studium-1',
          '/images/demo/archive-project.svg',
          'Testy kontrastu czarnej ramki PLA na oknie.',
        ),
      ],
    },
    {
      id: 'proj-seria-lodowkowa',
      title: 'Seria lodówkowa — tolerancje gniazd',
      slug: 'seria-lodowkowa-proto',
      year: 2025,
      summary:
        'Prototypy wklejanych gniazd 10×2 mm na magnesy neodymowe z naciskiem na równą tylną płaszczyznę.',
      photos: [
        makePhoto(
          'lodowka-1',
          '/images/demo/archive-project.svg',
          'Przekrój gniazda pod magnes 10×2 mm w PLA.',
        ),
      ],
    },
    {
      id: 'proj-zestaw-zimowy',
      title: 'Zestaw zimowy 2025',
      slug: 'zestaw-zimowy-2025',
      year: 2025,
      summary: 'Dokumentacja wcześniejszej 4-częściowej serii płaskich reliefów sezonowych.',
      photos: [
        makePhoto(
          'zimowy-1',
          '/images/demo/archive-project.svg',
          'Zestaw czterech płaskich reliefów zimowych.',
        ),
      ],
    },
  ],
  pages: [
    {
      id: 'page-o-mnie',
      title: 'O mnie',
      slug: 'o-mnie',
      body: [
        'Projektuję i drukuję w krótkich, limitowanych seriach. Każdy egzemplarz przechodzi kontrolę warstw i mocowania przed wysyłką.',
      ],
      seoDescription: 'Kim jestem i jak powstają krótkie serie druków 3D w pycshop.',
    },
  ],
} as const;
