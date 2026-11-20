type IconName = 'pencil' | 'star' | 'heart' | 'clock' | 'search' | 'download' | 'plus' | 'check' | 'close' | 'settings' | 'users' | 'phone' | 'chevron-left' | 'chevron-right' | 'external-link';

export default function Icon({ name }: { name: IconName }) {
  return <svg className="block shrink-0" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    {name === 'external-link' && <path d="M15 3h6v6m0-6L10 14M9 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4" />}
    {name === 'pencil' && <path d="m16 3 5 5-13 13H3v-5L16 3Zm-3 3 5 5" />}
    {name === 'star' && <path d="m12 3 2.8 5.8 6.4.9-4.6 4.5 1.1 6.4L12 17.6l-5.7 3 1.1-6.4-4.6-4.5 6.4-.9L12 3Z" />}
    {name === 'heart' && <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0l-1 1-1-1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z" />}
    {name === 'clock' && <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>}
    {name === 'search'  && <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m16 16 4 4" /></>}
    {name === 'download' && <path d="M12 3v12m-5-5 5 5 5-5M5 16v4h14v-4" />}
    {name === 'plus' && <path d="M12 5v14M5 12h14" />}
    {name === 'check' && <path d="m5 12 4 4L19 6" />}
    {name === 'close' && <path d="m6 6 12 12M18 6 6 18" />}
    {name === 'settings' && <><path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915" /><circle cx="12" cy="12" r="3" /></>}
    {name === 'users' && <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /><circle cx="9" cy="7" r="4" /></>}
    {name === 'phone' && <><rect x="6" y="2" width="12" height="20" rx="2" /><path d="M11 18h2" /></>}
    {name === 'chevron-left' && <path d="m15 18-6-6 6-6" />}
    {name === 'chevron-right' && <path d="m9 18 6-6-6-6" />}
  </svg>;
}
