/** Checks a language such as "fr" or "pt-BR", and writes it the usual way. Devices accept nonsense without an error. */
export function languageTag(language: string): string {
  try {
    const locale = new Intl.Locale(language)
    if (new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(locale.language)) return locale.toString()
  } catch { /* Not even built like one. */ }
  throw new Error(`"${language}" is not a language. Use a code such as "fr", "pt-BR" or "zh-Hant"`)
}
