![MySleep cover art](.github/readme/cover.png)

<h1 align="center">MySleep</h1>

![MySleep screenshots](.github/readme/screenshots.png)

## Direct Withings delivery on Android

The personal patched Withings app can deliver seven days hourly, or all local history on demand, to the MySleep inbox without a Mac. **Data & goal** shows the latest direct transfer. Turn off **Automatic Mac sync** there to skip automatic Mac requests while retaining manual sync and the pairing. Pending nights are included in the next Mac sync.

The Expo config plugin in `mobile/plugins` installs a write-only Android provider. Run `npx expo prebuild --platform android --no-install` from `mobile` after changing it. Both apps check the expected package and signer. The current pins match the personal builds, including MySleep's Expo template debug certificate. Use a private release key and update the pins before distribution.


<p align="center">
  <img src="docs/web-last-night.png" alt="MySleep web dashboard showing the Last Night view" width="520">
  &nbsp;
  <img src="docs/android-last-night.jpg" alt="MySleep Android app showing the Last Night view" width="227">
</p>

Open [MySleep](http://localhost:3014) on the Mac. The [dev-directory dashboard](http://localhost:7400) starts and stops the MySleep process. The site runs on loopback. Both clients clearly mark generated sample nights until you load recordings.

## Google backup

Android backs up saved nights, settings and undelivered Withings files to the phone's Google account about once a day, through `mobile/plugins/DailyBackup.kt`. This needs backup turned on in Android settings and a screen lock, which encrypts the backup. The Mac pairing is not included, so pair again after a restore. To back up now, run `adb shell bmgr backupnow com.kalenwallin.mysleep`. Android restores the backup when the app is installed again with the same signing key. Run `npx expo prebuild --platform android --no-install` from `mobile` after changing the plugin.

## Get your sleep data

Withings only allows Public API access with a Withings+ subscription, even for a personal app. Without it, use the free data archive.

1. Sign in to [Withings → Save my data](https://account.withings.com/export/user_select) and choose **Start my archive**. Withings emails you when it's ready.
2. Open the link in the email and choose **Recover your data as a csv file**. The browser saves `data_<initials>_<number>.zip` to Downloads.
3. While MySleep runs on the Mac, it imports new `data_*.zip` archives from Downloads automatically. Return to the MySleep tab, or press the refresh icon, to see them. The first scan triggers a macOS prompt for Downloads access. If access is denied, open **Data & goal** (**Connect Withings** before you have data) and choose the archive with **Choose archive or JSON**.
4. Request a new archive whenever you want newer nights. Each archive is complete, so importing it again only adds new nights.

With Withings+, you can use the API instead. Create a personal Public API application in the [Withings developer dashboard](https://developer.withings.com/dashboard/) and register `http://localhost:3014/withings/callback` exactly. Open **Withings API · requires Withings+** in MySleep, enter the client ID and secret, and approve the activity permission. The Mac downloads up to 32 days on the first sync and keeps history on later syncs.

**Choose archive or JSON** also accepts a JSON response from [Withings Sleep v2 Get](https://developer.withings.com/api-reference/#operation/sleepv2-get) with a body.series array, or a MySleep export. The web export contains personal measurements in plain JSON. Keep it private.

### Sleep Pad Bluetooth (experimental)

`scripts/wsm02_sync.py` reads a WSM02 running stock firmware 6201 directly over authenticated Bluetooth LE. It does not modify firmware, Wi-Fi, account settings, or stored records. The observed `0x0808` response currently supplies minute-level sleep stages plus HR/RR; no snoring, movement or SDNN measurements were found in the remaining bytes. Across five saved batches (2,003 records, 2,000 distinct timestamps), offsets 10–61 were all zero. This observation is specific to the captures tested. Each reply holds at most one record past the requested count and ends with an empty `0x0100` TLV. The script warns when a reply fills that limit or ends without the marker, because newer minutes may be missing. Run `python3 scripts/wsm02_sync.py --inspect path/to/interval-batch*.json` to check saved frame batches offline without importing data or printing readings. HR/RR scaling still needs comparison with a current Withings report.

The pad stops advertising after its startup window, so the current proof of concept requires a power cycle for each capture. Keep the bed empty, leave the reset button alone, and do not power cycle while a firmware update is in progress.

Install [Bleak](https://github.com/hbldh/bleak) in a private virtual environment, then provide the macOS peripheral UUID and an owner-only association JSON containing `{"kl":"…"}` once:

```sh
python3 -m venv ~/.config/mysleep/wsm02-venv
~/.config/mysleep/wsm02-venv/bin/pip install bleak
~/.config/mysleep/wsm02-venv/bin/python scripts/wsm02_sync.py \
  --peer 'COREBLUETOOTH-UUID' --association /private/path/to/association.json
```

Power cycle the pad when the script says it is waiting. A successful capture imports into the running MySleep server on loopback. The script saves the UUID and association key in `~/.config/mysleep/wsm02.json` with owner-only permissions, so later runs need no options. Keep that file and the association JSON private. Use `--output /path/to/nights.json` for a portable copy, or `--no-import` to capture without importing.

Both clients also provide **Sync Sleep Pad**. Start it, then unplug the pad for five seconds and plug it back in when prompted. The website and Android app show authentication and capture progress, import the new records, and refresh the displayed night. Android uses the same Tailscale pairing as **Sync from Mac**. The job runs on the Mac, so keep MySleep and Tailscale running.

## Use the phone

1. Install **MySleep-1.0-arm64.apk** on the Galaxy. Connect the phone and Mac to your Tailscale network.
2. On the Mac, open **Data & goal** and choose **Pair Android**. It appears once the Mac has nights. On Android, tap **Demo · Connect**, enter the eight-digit code within five minutes, then **Sync from Mac**.
3. After pairing, the phone syncs from the Mac each time you open MySleep or return to it, at most every 30 seconds. **Data & goal** shows the last successful Mac sync and, if the latest automatic sync failed, why. Tap **Sync Again** and choose **Sync from Mac** or **Sync Sleep Pad** to sync on demand. The Mac must be awake with MySleep running during sync. Saved nights remain available offline.
4. Adjust your goal on each device. The default is eight hours.

### Health Connect

Android can import sleep that other apps save to Health Connect, such as a RingConn ring. Open **Data & goal**, choose **Import from Health Connect**, and allow sleep, heart rate, respiratory rate and past data. The first import reads all the history Health Connect allows. After that, the phone reads the last two days whenever you open MySleep or return to it, at most every 30 seconds, without the Mac. **Read Health Connect again** reads on demand. **Health Connect access** opens Health Connect to review or remove access.

Each session is labeled with the app that wrote it. Where it overlaps a mat recording, the night shows both, and the longer one counts as main sleep. Heart rate and respiratory rate come from the same app's readings during the session; a ring samples them every few minutes, so the charts join its readings. Stages map to awake, light, deep and REM. A session without stages counts as unclassified sleep. Health Connect has no snoring or movement data. Withings appears only if the Withings app writes sleep to Health Connect.

### Phone estimate

Android can estimate nights that nothing else recorded, such as on a trip without a mat or ring. Open **Data & goal**, turn on **Estimate missing nights**, and allow Usage access for MySleep. If Android says the setting is restricted, open MySleep's App info page, choose **Allow restricted settings** from the menu, and try again.

The estimate is the longest overnight stretch, from 3 to 14 hours, between putting the phone down and next unlocking it. Waking the screen without unlocking doesn't end it. A check of up to 3 minutes between midnight and 6 AM counts as awake time. An alarm or call shown over the lock screen can count as an unlock. MySleep reads only screen, lock and power events, not which apps were used.

A phone estimate has times but no stages. It isn't scored or counted in Trends. The Regularity card shows it in outline, without counting it in the rating or averages. Any overlapping recording replaces it, and so does another recording of at least 3 hours on the same wake date. Android keeps usage events for only a few days, so the periodic background check also saves estimates to `estimates.json`. Estimates reach the Mac and website on the next sync, where the same rules apply. **Clear phone data** removes them and turns the feature off. The native code is in `mobile/modules/phone-usage`.

### Add sleep from lock times

On Android, tap **+ Add sleep** on a day's report to see when your phone was locked. Each time runs from putting the phone down to next unlocking it and is listed on the day you unlocked it. Pick one, adjust its start and end, choose **Nap** or **Sleep**, and add it. This needs Usage access, but not **Estimate missing nights**. **Data & goal** sets the shortest time to list, 15 minutes by default.

Added sleep never changes a recording. A nap joins that day's naps and counts toward sleep debt. Sleep on a day that already has a recording becomes another recording, left out of Trends until you choose **Approve for Trends**. On a day with nothing else, it is the main sleep and counts in Trends; a nap on its own doesn't. Added sleep has no stages, so it isn't scored. Open it to edit its times or remove it.

When a day has two or more times taken from phone use, such as a phone estimate and an added nap, tap **Combine** above the recordings on Android or the website, choose which to join, and confirm. They become one sleep record that takes the place of the estimate, with the time between them counted as awake. Like other added sleep, it counts in Trends unless the day has a recording. If it includes a phone estimate, the Regularity card keeps it in outline and out of the rating and averages. Combining only naps makes a longer nap. **Split** brings the separate times back. It syncs with your goal, edits and approvals.

Android drops these events after a few days, so MySleep saves lock times of 5 minutes or longer for 60 days in `locks.json` on the phone, including during the background check. Only sleep you add leaves the phone. **Clear phone data** removes both.

## Privacy and calculations

The Mac holds OAuth credentials, the phone token, a recording cache and a list of imported archives under `~/.config/mysleep/` with owner-only file permissions. Archives stay in Downloads. MySleep only reads them. The browser stores nights in Dexie / IndexedDB. Android stores nights in the app sandbox and the pairing token in SecureStore. Nights read from Health Connect stay on the phone; they don't reach the Mac or the website. The optional pairing action starts a separate HTTPS Tailscale Serve endpoint on port 8454 pointing to the token-protected phone service on loopback port 3015. Only the paired phone token or a short-lived code can request data. Pairing another phone replaces the token. Clear data on the Mac to remove its credentials, phone token, cache and current browser data. Archives already in Downloads stay skipped after clearing. Choose one manually to import it again. Clear the phone and any other browser copies separately. Remove app access at Withings to revoke provider authorization.

The shared model rounds intervals to minutes, joins segments up to an hour apart, and uses the longest session per local wake date as main sleep. Select a nap in the recordings list to inspect its stages and available sensor graphs. Edit or restore its times just like main sleep. Nap edits update nap totals independently. A single session is always primary. A recording that lies within another and agrees with it on every shared minute, such as a pad transfer cut short, folds into that copy. Other differing recordings of main sleep stay selectable. Select a recording and choose **Approve for Trends** to make it the first recording and the only one used in Trends for that night. Previewing another recording leaves the choice unchanged. Approvals are saved separately on each phone or browser. Regularity places main sleep from the seven wake dates ending with the viewed night on one clock. It rates the larger standard deviation of bedtimes and rise times: Good up to 30 minutes, Fair up to an hour, Irregular beyond that, and unrated below three nights. Only main sleep contributes to the sleep score. Previously discarded sessions require reimporting a source that still contains them. Archive nights are trimmed to the session bounds in the archive's sleep.csv, so they match the Withings app. Archives leave the respiratory rate file empty, so MySleep uses the mat's chest movement rate. Archive snoring is a per-minute flag, counted as a full minute. Blank measurements stay missing. Gaps count toward elapsed time in bed. The timeline uses local device time. Movement depends on the mat and region. Resting heart rate is approximated with sleeping pulse. The respiratory chart shows positive readings in breaths per minute. Averages use sleeping minutes, and trends average nightly means with data. Awakenings count sleep interruptions with explicitly awake minutes between sleep periods. Missing minutes break uninterrupted sleep without counting as awake. Estimated Sleep Debt is the daily goal multiplied by the number of recorded wake dates, minus all minutes asleep during main sleep and naps, with a minimum of zero. Extra sleep offsets shortfalls in either order within the selected period. The weekend comparison uses Saturday and Sunday wake dates.

The personal score awards up to 60 points for reaching the sleep goal, 25 for the fraction of time in bed asleep and 15 for bedtime consistency. Timing loses one point per eight minutes away from the prior 30-day mean bedtime. Each component is rounded and bounded. When there is no history, the score is normalized from 85 to 100. Open the score breakdown to see each contribution.

## Development

- Web uses TanStack Start, React, Dexie and Oxc. In `web`, run `npm ci`, then `npm run dev` if dev-directory isn't running it. The Withings bridge runs in Vite dev mode. `npm run build` validates the UI bundle. Use `npm run format && npm run check` for formatting, type checks and lint.
- Android uses Expo SDK 58, Expo Router and react-native-svg. In `mobile`, run `npm ci` and set `EXPO_PUBLIC_MY_SLEEP_URL` in .env.local to your Mac's Tailscale HTTPS origin on port 8454. This is a public address in the binary. Never put credentials there. Run `npx expo prebuild --platform android` and `cd android && ./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a` for a local personal build. Preserve the signing key for updates. The local build uses the Expo template debug signing configuration.
- Run `bun test scripts/sleep.test.ts` at the project root. Shared normalization, scoring, and trend calculations live in mobile/src/sleep.ts. The Withings archive reader lives in web/archive.ts and runs only on the Mac.
- [TanStack Charts](https://tanstack.com/charts/latest/docs/comparison) offers a declarative mark and channel grammar. [Recharts](https://recharts.org/) provides composed React charts for the web. Both work for conventional web plots. MySleep uses shared geometry and native or browser SVG to keep the minute cursor, stages, gaps and event bars aligned without separate chart engines.
