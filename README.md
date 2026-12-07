# Linkup

Offline group chat, push-to-talk voice notes and a friend finder for when there is no network at all.
Phones talk directly over Bluetooth and peer-to-peer Wi-Fi, and messages hop through your crew's phones.
No internet, SIM, account or server.

## What it does

- **Group chat** for everyone on the same crew code, with quick-tap messages ("Where are you?", "Meet at the spot").
- **Hold to talk**: record up to 20 s, release to send. Tap a voice note to play it.
- **Friend finder**: an arrow and distance to each friend's last GPS fix. GPS works without internet.
- **Catch-up**: if a friend's phone was out of range or the app was closed, they get the missed messages as soon as they're back near anyone in the crew.
- Vibrates on new messages. The phone stays awake while Linkup is open.

## Limits

- Linkup only runs **while it's open on screen**. iPhone pauses it when locked, so keep it open, turn brightness down and bring a power bank.
- Range is roughly tens of metres phone to phone in a dense crowd. Distance comes from hopping through your friends' phones.
- Up to 8 phones linked directly at once.
- If a jammer blocks Bluetooth/Wi-Fi frequencies too, no phone app can get through. Agree a meeting spot as a backup.

## Install on iPhones (Mac + Xcode, free Apple ID)

1. Install **Xcode** from the Mac App Store. If it isn't installed yet, start now: it's a big download.
2. Download this branch (Code → Download ZIP), unzip it and double-click `Linkup.xcodeproj`.
3. Xcode → Settings → Accounts → **+** → Apple ID → sign in.
4. Click **Linkup** at the top of the left sidebar → target **Linkup** → **Signing & Capabilities** → Team: *Your Name (Personal Team)*.
   If it says the bundle identifier isn't available, change the end of **Bundle Identifier** (for example `…linkup.k7q2` → `…linkup.harsh`).
5. Plug in the iPhone with a cable, unlock it, and tap **Trust**.
6. On the iPhone, go to Settings → Privacy & Security → **Developer Mode** → On → restart → confirm. This option appears once the phone has been plugged into Xcode.
7. In Xcode's top bar, pick the iPhone as the destination and press **▶ Run**. The first time can take a few minutes.
8. On the iPhone, go to Settings → General → **VPN & Device Management** → your Apple ID → **Trust**.
9. Open Linkup and **allow** Local Network, Bluetooth, Microphone and Location.

Repeat steps 5–9 for each friend's phone.

- **A free Apple ID can install on 3 iPhones.** For more phones, add a second Apple ID in Xcode (a friend's), pick that Personal Team, change the bundle-ID ending, and run again. Different bundle IDs still talk to each other.
- The app keeps working for **7 days**, then needs reinstalling the same way.

### No Xcode? Use Sideloadly (Mac or Windows)

Download `Linkup-unsigned.ipa` from the `linkup-results` branch, install Sideloadly, plug in the iPhone, drag the .ipa in, sign in with an Apple ID and press Start.
Then do steps 6 and 8–9 above. The same limits apply: 3 phones per Apple ID, 7 days.
Sideloadly asks for your Apple ID password, so a spare Apple ID is a good idea.

## Test before the event

1. Everyone opens Linkup with the **same crew code**.
2. Turn on **airplane mode**, then switch **Bluetooth and Wi-Fi back on** (Wi-Fi doesn't need to join a network).
3. Send texts and a voice note across rooms. Close one person's app, send messages, reopen it, and check they catch up.

## Under the hood

- `Linkup/MeshCore.swift`: transport-agnostic mesh logic. It handles de-duplication, relay with hop limits, an inventory sync on every new link (store-and-forward), the crew filter and the history cap.
- `Linkup/MeshService.swift`: runs it over Multipeer Connectivity, with an encrypted session.
- `Tests/main.swift`: the backtest. It runs fixed scenarios plus thousands of randomised crowds with link drops mid-transfer, app relaunches and strangers. It checks that every message reaches every crew member exactly once.
- `scripts/sim_e2e.sh`: two simulated iPhones chat and swap a voice note. Then one app is killed and relaunched, and it must catch up.
- CI: `.github/workflows/linkup.yml` publishes results, screenshots and the unsigned .ipa to the `linkup-results` branch.
