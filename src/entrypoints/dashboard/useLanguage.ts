import { useSyncExternalStore } from 'react';
import { languagePreference, subscribeLanguage } from '../../lib/i18n';
export const useLanguage = () => useSyncExternalStore(subscribeLanguage, languagePreference);
