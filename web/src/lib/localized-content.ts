type Translator = (message: string) => string;

const CJK_RE = /[\u3400-\u9fff]/;

export function hasCjk(text: string | null | undefined): boolean {
  return Boolean(text && CJK_RE.test(text));
}

/**
 * Display user/content text in the active locale without leaking Chinese into
 * English mode: prefer the stored English field, then a dictionary translation
 * of the Chinese original, then a clean English fallback label.
 */
export function localizedText(
  locale: string,
  t: Translator,
  primary: string | null | undefined,
  english: string | null | undefined,
  fallback: string,
): string {
  if (locale !== "en") return (primary || english || fallback).trim() || fallback;
  const stored = (english || "").trim();
  if (stored) return stored;
  const original = (primary || "").trim();
  if (!original) return fallback;
  if (!hasCjk(original)) return original;
  const translated = t(original).trim();
  if (translated && translated !== original && !hasCjk(translated)) return translated;
  return fallback;
}

export function humanizeSlug(slug: string | null | undefined): string {
  const words = (slug || "").replace(/[-_]+/g, " ").trim();
  if (!words) return "";
  return words.replace(/\b\w/g, (letter) => letter.toUpperCase());
}
