import { messages, type MessageKey } from './messages';

export type Language = 'en' | 'zh' | 'ja';
export type LanguagePreference = Language | 'system';
const KEY = 'gooz:language';
const listeners = new Set<() => void>();
export function languagePreference(): LanguagePreference {
  try { const value = localStorage.getItem(KEY); return value === 'en' || value === 'zh' || value === 'ja' ? value : 'system'; }
  catch { return 'system'; }
}
export function resolveLanguage(preference: LanguagePreference, languages: readonly string[]): Language {
  if (preference !== 'system') return preference;
  for (const language of languages) {
    const base = language.toLowerCase().split('-')[0];
    if (base === 'zh' || base === 'ja' || base === 'en') return base;
  }
  return 'en';
}
export const currentLanguage = () => resolveLanguage(languagePreference(), typeof navigator === 'undefined' ? [] : navigator.languages ?? [navigator.language ?? 'en']);
export function setLanguage(value: LanguagePreference) {
  localStorage.setItem(KEY, value);
  listeners.forEach(listener => listener());
}
export function subscribeLanguage(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
if (typeof window !== 'undefined') window.addEventListener('storage', event => {
  if (event.key === KEY || event.key === null) listeners.forEach(listener => listener());
});

/** Whole messages, including counts, keep word order natural in every language. */
export function translate(language: Language, key: MessageKey, ...args: unknown[]): string {
  const template = messages[key][language];
  return template.replace(/\{(\d+)\}/g, (_, index: string) => String(args[Number(index)] ?? `{${index}}`));
}
export const t = (key: MessageKey, ...args: unknown[]) => translate(currentLanguage(), key, ...args);
