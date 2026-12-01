# Partner location widgets

Both platforms show the last position shared by the other person. iOS uses
the DuoNestWidget extension and App Group `group.com.belka.duonest`.

## Families and content

On iOS, the Home Screen supports small, medium, large and extra large (iPad)
widgets. The Lock Screen supports inline, circular and rectangular widgets.
StandBy uses the supported Home Screen family. Large layouts also show accuracy.
Sensitive content is marked with `privacySensitive()`. Both platforms open the
location map in DuoNest when the user taps the widget.

## Data and background delivery

- `/api/widget/location` reuses the opaque, read-only widget credential. Each read
  verifies account, current membership, partner profile, active sharing grant and
  location expiry. No Firebase refresh token is given to the extension.
- Opening or returning to DuoNest calls `/api/location/request` once the signed-in
  pair is ready. The server verifies both memberships and the recipient's
  sharing grant. It reuses fixes under two minutes old and allows one request
  every two minutes. The silent push carries a credential for one upload within
  45 seconds. Each share uses the phone that registered the grant.
- The recipient's phone attempts a single read. iOS uses Core Location and
  Android schedules a WorkManager job. Background responses require background
  location access. Force-quitting the app, loss of connectivity and system
  scheduling can delay or prevent a response. Stopping sharing revokes pending
  requests and removes the last fix.
- A Firestore trigger sends widget refresh signals on updates and deletes.
  On iOS 26+, WidgetKit can reload independently of the app process. Both platforms
  schedule a fallback refresh after 30 minutes. The map and widgets display
  the last fix with its capture time for up to 24 hours. Opening the signed-in app
  renews the 14-day widget read credential.

## Release and validation

Deploy Functions `api` and `refreshPartnerLocationWidgets` before releasing the
new iOS and Android builds. The trigger needs the existing `APNS_KEY_PRODUCTION` and
`APNS_KEY_SANDBOX` secrets. The existing WidgetKit APNs team/topic and App Group
entitlements are reused. The Android build declares `ACCESS_BACKGROUND_LOCATION`.

### Checks

- `npm --prefix functions run build`
- `node --test functions/tests/duoLocation.cjs functions/tests/widgetLocation.cjs`
- Swift typecheck for all widget sources against the iOS SDK with
  `-application-extension` and minimum target iOS 17.

On paired physical phones, verify that opening DuoNest requests a fix with the
recipient app in the foreground and with the recipient's screen locked. Check
the displayed capture time after force-quit and offline use. Verify that stopping
sharing, signing out and unpairing revoke sharing. Test long names and addresses,
all iOS widget families, Lock Screen privacy and iOS 26 WidgetKit push delivery.
Verify that drawing and pet widget updates still arrive.
