# Partner location widgets

Both platforms show the last position shared by the other person. iOS uses
the DuoNestWidget extension and App Group `group.com.belka.duonest`.

## Families and content

The iOS extension supports the small Home Screen widget. Sensitive content is marked with `privacySensitive()`. Both platforms open the
location map in DuoNest when the user taps the widget.

## Data and background delivery

- `/api/widget/location` reuses the opaque, read-only widget credential. Each read
  verifies account, current membership, partner profile, active sharing grant and
  location expiry. No Firebase refresh token is given to the extension.
- Opening the location map or returning to it calls `/api/location/request` once the signed-in
  pair is ready. The server verifies both memberships and the recipient's
  sharing grant. It reuses fixes under two minutes old and allows one request
  every two minutes. The location request carries a credential for one upload within
  90 seconds. Each share uses the phone that registered the grant.
- The recipient's phone attempts a single read. iOS uses Core Location and
  Android schedules a WorkManager job. Background responses require background
  location access. Force-quitting the app, loss of connectivity and system
  scheduling can delay or prevent a response. Stopping sharing revokes pending
  requests and removes the last fix.
- Movement sharing requires a separate opt-in in Nest settings. iOS monitors
  significant location changes. Android receives passive system locations.
  The server filters successive automatic fixes by time (15 minutes), distance
  (500 metres) and reported accuracy. A widget refresh only reads the server.
- A stop on the publishing phone clears its local credentials immediately. A
  queued revocation is bound to the stopped grant and can finish after sign-out
  when this installation next runs with a connection. Reading the widget offline
  can still show the last cached fix until expiry.
- A Firestore trigger sends widget refresh signals on updates and deletes.
  On iOS 26+, WidgetKit can reload independently of the app process. Both platforms
  schedule a fallback refresh after 30 minutes. The map and widgets display
  the last fix with its capture time for up to 24 hours. Opening the signed-in app
  renews the 14-day widget read credential.

## Release and validation

Deploy Functions `api` and `refreshPartnerLocationWidgets` before releasing the
new iOS and Android builds. The trigger needs the existing `APNS_KEY_PRODUCTION` and
`APNS_KEY_SANDBOX` secrets. The existing WidgetKit APNs team/topic and App Group
entitlements are reused. For the DuoLocationPush extension, provision its bundle ID and the shared App Group, enable Location Push on the host app, and allow the APNs signing key to send to `com.belka.duonest.location-query`. The app uses the existing silent push path until a location push token is registered. The Android build declares `ACCESS_BACKGROUND_LOCATION`.

### Checks

- `npm --prefix functions run build`
- `node --test functions/tests/duoLocation.cjs functions/tests/widgetLocation.cjs`
- Swift typecheck for all widget sources against the iOS SDK with
  `-application-extension` and minimum target iOS 17.

On paired physical phones, verify that opening the map requests a fix with the
recipient app in the foreground and with the recipient's screen locked. Check
the displayed capture time after force-quit and offline use. Verify that stopping
sharing, signing out and unpairing revoke sharing. Test long names and addresses,
small widget layout, privacy redaction and iOS 26 WidgetKit push delivery.
Verify that drawing and pet widget updates still arrive.
