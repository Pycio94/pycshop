# M17 Real-Device & Screen-Reader Sign-Off Checklist

Automated lab checks run in CI (`pnpm check:budgets`, `.lighthouserc.json`, `tests/e2e/m17-perf-a11y.spec.ts`). Complete this quick (~10 minute) manual pass on a real phone and screen reader before `M19` production launch.

## 1. NVDA (Windows + Chrome or Firefox)

- [ ] Press `Tab` on `/` — first focus lands on „Przejdź do treści” (`#main-content`) and `Enter` skips the header.
- [ ] Navigate landmarks (`D`): `header`, `nav`, `main`, `footer` announce cleanly in Polish.
- [ ] On `DropStatus`, visual countdown digits are skipped; the full Polish schedule sentence is read once.
- [ ] On `/produkty/mikolaj-crash`, switching variants in `VariantSelector` announces updated price/stock without losing focus or jumping scroll.
- [ ] Open `CartDrawer` (`Otwórz koszyk`) — focus traps inside `<dialog>`, `Esc` closes it, and focus returns to the cart button.
- [ ] On `/kasa`, submit an empty form — focus moves to the error summary; links jump to each invalid field including `#checkout-acceptedTerms`.
- [ ] On `/zamowienie/[token]` and `/lista/potwierdz`, headings and masked buyer PII read logically.

## 2. VoiceOver (iOS Safari or macOS)

- [ ] Swipe through the Home `Reel` and product `PhotoGrid` — meaningful Polish alt text is read, decorative images are silent.
- [ ] Open `GalleryViewer` — swipe left/right between photos, close via button or `Esc`, focus returns to the triggering tile.
- [ ] Open the InPost Paczkomat picker `<dialog>` on `/kasa` — pick a locker and confirm focus returns to „Wybierz Paczkomat na mapie”.

## 3. Real Mid-Range Android Phone (4G / Throttled)

- [ ] Scroll from top to bottom of `/` — smooth visual flow, sticky image frame stays `<= 42svh` / `300 px` and never covers text or focused inputs.
- [ ] On `/produkty/mikolaj-crash`, the sticky bottom bar respects safe-area insets and never hides interactive controls.
- [ ] Rotate to landscape (`< 600 px` height) and pinch/zoom to `200%` — `Reel` falls back to plain vertical flow with zero horizontal scrolling.
- [ ] Enable **Reduce motion / Remove animations** in OS settings — reload `/` and confirm plain vertical flow with zero fades/slides.
- [ ] Disable JavaScript — confirm `/`, `/produkty/mikolaj-crash`, `/archiwum`, and all 4 legal pages remain completely readable.
