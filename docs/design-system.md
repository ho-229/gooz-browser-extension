# Dashboard styles and layout

The dashboard presents accounts in a monochrome grid. The Tailwind `@theme` defines colors, type sizes, corner radii and shadows. Shared buttons, filter chips and dialogs use the component layer. Each TSX component owns its layout and responsive behavior. [Theme and shared controls](../src/entrypoints/dashboard/style.css)

The import and export checklist stands alone until the first accounts arrive. On desktop it then sits beside the grid. At 800 px or narrower, the header switches between the list and the checklist. The dashboard owns the import state, so switching panels keeps the import running. The checklist highlights the next action and allows anyone with a saved list to skip directly to export. A phone transfer is complete when the phone confirms saving. For file exports the extension can report only that it started the download.

The grid calculates how many whole cards fit in the available width and height. When changing card height, target width or spacing, update the pagination constants so the page size agrees with the layout. Each card's profile link and remove button are separate keyboard targets. Transfer errors appear inside the send dialog with the `alert` role. [Grid pagination](../src/lib/grid-pagination.ts) · [Account grid](../src/entrypoints/dashboard/AccountGrid.tsx)
