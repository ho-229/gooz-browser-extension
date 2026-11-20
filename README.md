# gooz browser extension

Import the accounts you follow on X and Pixiv into gooz for Android. The extension collects profiles and available X pinned posts. On your phone, you can match artists to an event, confirm their booths and plan a tour.

## Import a following list

1. Open a signed-in X or Pixiv tab and click the gooz toolbar icon. The dashboard recognizes the site. You can also paste individual profile links into the dashboard.
2. Start the import. The extension follows X's pagination cursor and reads public and private Pixiv follows separately. It saves progress after each page, so you can pause and resume. If you close the source tab or navigate to another site, click the toolbar icon on X or Pixiv again to reconnect.
3. Connect both devices to the same Wi-Fi. On Android, open **Settings → Your data → Receive following list**. In the extension, choose **Send to phone**. Find the phone or enter the address on its receive screen. The first connection requires the eight-digit pairing code. Review and save the list on the phone to see the result in the extension.

To transfer a file, export JSON from **Settings → Your data** in the extension and import it on the phone. Both file export and direct transfer include the entire list, even when the dashboard shows a filtered list or a single page. [LAN transfer and troubleshooting](docs/lan-transfer.md)

## How imports merge

Each browser profile has one following list. The extension tracks progress separately for each platform and signed-in account, so imports from different accounts can contribute to the same list. It merges records by platform and stable user ID. An X profile added by handle can acquire its numeric ID on a later import. Artists with matching names on different platforms keep separate records.

The list format uses `schemaVersion: 1` and contains `accounts` and `coverage: "partial"`. A file export also includes `exportedAt`. Accounts missing from a partial import stay in the saved list. When X supplies pinned post IDs, the extension fetches those posts in batches. Profiles remain available for export if a post cannot be retrieved. An empty `pinnedPosts` array means the account has no pinned posts. An absent field means the extension has not obtained that information. [Account model](src/lib/accounts.ts) · [Export format](src/lib/account-export.ts)

## Local development

Use Node.js 22.12 or later and npm. From the repository root, install dependencies and start the development build.

```sh
npm ci
npm run dev
```

Run `npm run check` for type checking, tests and a production build. To use the extension in Chrome or Edge, run `npm run build`, enable developer mode on the browser's extensions page and load `.output/chrome-mv3` as an unpacked extension. After rebuilding, reload the extension and reopen its dashboard.

[Dashboard source](src/entrypoints/dashboard) · [Dashboard styles and layout](docs/design-system.md) · [Platform imports and storage](src/lib)
