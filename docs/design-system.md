# Dashboard styles and layout

The dashboard presents accounts in a monochrome grid. The Tailwind `@theme` defines colors, type sizes, corner radii and shadows. Shared buttons, filter chips and dialogs use the component layer. Each TSX component owns its layout and responsive behavior. [Theme and shared controls](../src/entrypoints/dashboard/style.css)

On desktop, the import panel sits on the right and the grid fills the remaining width. At 800 px or narrower, the header lets you switch between the list and the import panel. The dashboard owns the import state, so switching panels keeps the import running.

The grid calculates how many whole cards fit in the available width and height. When changing card height, target width or spacing, update the pagination constants so the page size agrees with the layout. Each card's profile link and remove button are separate keyboard targets. Transfer errors appear inside the send dialog with the `alert` role. [Grid pagination](../src/lib/grid-pagination.ts) · [Account grid](../src/entrypoints/dashboard/AccountGrid.tsx)
