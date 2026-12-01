const hasTime = (iso: string): boolean => /T\d/.test(iso);

export function formatFixDate(iso: string | null | undefined, lang: string): string | null {
  if (!iso) return null;
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return iso;
  const withTime = hasTime(iso);
  return new Intl.DateTimeFormat(lang, { dateStyle: 'medium', ...(withTime ? { timeStyle: 'short' as const } : { timeZone: 'UTC' }) }).format(new Date(time));
}
