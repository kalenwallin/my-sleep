const { withAndroidManifest, withDangerousMod } = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");

// DailyBackup sends the daily Google backup. These rules cover copying to a new phone.
// Includes saved nights, settings and undelivered Withings files. The Mac token is left out because
// its Keystore key never leaves the phone. Health data is only uploaded when Android can encrypt it
// with the screen lock.
const include = `
    <include domain="file" path="sleep.json"/>
    <include domain="file" path="withings"/>`;
const files = {
  // Android 12 and newer
  "backup_rules.xml": `<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
  <cloud-backup disableIfNoEncryptionCapabilities="true">${include}
  </cloud-backup>
  <device-transfer>${include}
  </device-transfer>
</data-extraction-rules>
`,
  // Android 11 and older
  "backup_rules_legacy.xml": `<?xml version="1.0" encoding="utf-8"?>
<full-backup-content>${include}
</full-backup-content>
`,
};

module.exports = function withBackup(config) {
  config = withAndroidManifest(config, (c) => {
    Object.assign(c.modResults.manifest.application[0].$, {
      "android:allowBackup": "true",
      "android:backupAgent": "com.kalenwallin.mysleep.DailyBackup",
      "android:dataExtractionRules": "@xml/backup_rules",
      "android:fullBackupContent": "@xml/backup_rules_legacy",
    });
    return c;
  });
  return withDangerousMod(config, [
    "android",
    async (c) => {
      const dir = path.join(c.modRequest.platformProjectRoot, "app/src/main/res/xml");
      fs.mkdirSync(dir, { recursive: true });
      const source = path.join(c.modRequest.platformProjectRoot, "app/src/main/java/com/kalenwallin/mysleep");
      fs.mkdirSync(source, { recursive: true });
      fs.copyFileSync(path.join(__dirname, "DailyBackup.kt"), path.join(source, "DailyBackup.kt"));
      for (const [name, xml] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), xml);
      return c;
    },
  ]);
};
