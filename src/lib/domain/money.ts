const plnFormatter = new Intl.NumberFormat('pl-PL', {
  style: 'currency',
  currency: 'PLN',
});

/**
 * Formats integer grosz amount as Polish PLN currency string (e.g. `4900` -> `49,00 zł`).
 */
export function formatPln(amountMinor: number): string {
  return plnFormatter.format(amountMinor / 100);
}

/**
 * Formats a price range: single value when equal, otherwise `"od <min>"`.
 */
export function formatPlnFrom(minMinor: number, maxMinor: number): string {
  if (minMinor === maxMinor) {
    return formatPln(minMinor);
  }
  return `od ${formatPln(minMinor)}`;
}
