# LAN transfer protocol v1

Open **Receive following list** on Android and **Send to phone** in the extension in either order. The extension uses the optional `http://*/*` permission for up to one minute of discovery. It checks the last phone once per second. If the phone is unavailable, the extension also checks a limited set of private addresses and repeats the search at most once every ten seconds. Closing the dialog or choosing manual entry stops discovery. You can decline discovery and grant access to the phone address alone.

The dialog asks for the eight-digit code when the phone is new, the app has been reinstalled or the saved pairing has expired. It sends the list only after you select the send button. The extension remembers a new address or pairing only after receiving an authenticated import receipt.

## Request sequence

| Request | Purpose |
| --- | --- |
| `GET /v1/hello` | Check the service and protocol. Read the device ID, current session ID, salt, device name and optional `pairCheck` capability. |
| `POST /v1/check` | For a known device advertising `pairCheck`, exchange an encrypted UUID challenge and echo before sending any accounts. HTTP 401 prompts for a fresh code. Older receivers check the pairing on import. |
| `POST /v1/pair` | To pair or renew a pairing, send the client ID encrypted with a temporary key. The receiver returns the persistent pairing key in an encrypted response. |
| `POST /v1/import` | Send the list and a unique `transferId` using the persistent key. The receiver returns an import preview. |
| `POST /v1/status` | Check the receipt for that `transferId`. A `pending` transfer is awaiting a decision on the phone. The final receipt is `saved` or `cancelled`. |

Pairing uses PBKDF2-HMAC-SHA256 with a 16-byte salt and 100,000 iterations to derive a 256-bit key. List and receipt messages use AES-256-GCM with a fresh random 12-byte IV. The associated data is `sessionId:route` for requests, with `:response` appended for responses. Pair for the first time on a trusted LAN. [Transfer client and wire format](../src/lib/lan-transfer.ts)

The account payload in `/v1/import` matches the following-list JSON format. Each transfer is limited to 32 MiB and 50,000 accounts. The receiver merges accounts by identity. Closing the send dialog stops receipt polling. A preview already delivered to the phone can still be saved or cancelled there. If the connection drops, check the outcome on the phone before sending again.

## If the phone cannot be found

- Connect both devices to the same local network, keep the receive screen open and grant the required local network permissions. Guest Wi-Fi can isolate devices from one another.
- Enter the exact `IP:port` shown on the phone. Discovery uses port `47653`. If that port is busy, the phone may listen on another one.
- Check the send dialog for permission errors or connection timeouts. If an updated unpacked extension reports a missing optional permission, reload it on the browser's extensions page and reopen the dashboard. [Host permission requests](../src/lib/lan-permissions.ts)

## Test with an Android device

Install the Android debug APK and its androidTest APK on a test device on the same LAN. Start the receiver test in one terminal.

```sh
adb shell am instrument -w -e class app.gooz.android.LanDeviceTest -e goozLanHarness true app.gooz.android.test/app.gooz.android.MapTestRunner
```

In another terminal, set `GOOZ_ADB` to the adb executable and `GOOZ_DEVICE` to the device serial number. From the extension repository, run `node scripts/test-lan-device.mjs`. The script uses synthetic accounts to check pairing, confirmation, cancellation and repeat transfers. [Device test harness](../scripts/test-lan-device.mjs)
