# gooz browser extension

Import the accounts you follow on X and Pixiv into gooz for Android. The extension collects profiles and available X pinned posts. On your phone, you can match artists to an event, confirm their booths and plan a tour.

## Import a following list

1. **Choose a source.** Sign in to X or Pixiv and click the gooz toolbar icon on that tab. Keep the tab open during import. To switch sources, click the same icon on the other site's tab.
2. **Import following.** Choose **Import from X** or **Import from Pixiv** on the dashboard. The extension resumes unfinished imports and starts a fresh scan if the last import finished.
3. **Export your list.** Choose **Send to phone** or **Download JSON**. Both options include all saved accounts across platforms and pages, even with filters applied. You can export an existing list without reconnecting.

For direct transfer, connect both devices to the same Wi-Fi. In gooz on Android, open **Settings → Your data → Receive following list**. Click **Send to phone** in the extension to find the receiver automatically. Choose the phone if several appear. Enter the eight-digit code only when prompted, then send the list. Review and save it on the phone. [LAN transfer and troubleshooting](docs/lan-transfer.md)

## Add individual profiles

Use **Paste profile links** to add one X or Pixiv profile per line. When you submit, gooz reads only the listed profiles on the connected site, including available X pinned posts. It saves links for the other site locally. You can also save links without connecting either site.

To fill in missing profiles, click the gooz toolbar icon on the signed-in site, then choose **Fetch X profiles** or **Fetch Pixiv profiles**. This uses temporary tab access and leaves the following import and its progress alone.

## How imports merge

Each browser profile has one following list. The extension tracks progress separately for each platform and signed-in account, so imports from different accounts can contribute to the same list. It merges records by platform and stable user ID. An X profile added by handle can acquire its numeric ID on a later import. If several known IDs share that handle, the link stays separate until the match is unique. Artists with matching names on different platforms keep separate records.

The list format uses `schemaVersion: 1` and contains `accounts` and `coverage: "partial"`. A file export also includes `exportedAt`. Accounts missing from a partial import stay in the saved list. When X supplies pinned post IDs, the extension fetches those posts in batches. Profiles remain available for export if a post cannot be retrieved. An empty `pinnedPosts` array means the account has no pinned posts. An absent field means the extension has not obtained that information. [Account model](src/lib/accounts.ts) · [Export format](src/lib/account-export.ts)

## Local development

Use Node.js 22.12 or later and npm. From the repository root, install dependencies and start the development build.

```sh
npm ci
npm run dev
```

Run `npm run check` for type checking, tests and a production build. To use the extension in Chrome or Edge, run `npm run build`, enable developer mode on the browser's extensions page and load `.output/chrome-mv3` as an unpacked extension. After rebuilding, reload the extension and reopen its dashboard.

[Dashboard source](src/entrypoints/dashboard) · [Dashboard styles and layout](docs/design-system.md) · [Platform imports and storage](src/lib)
