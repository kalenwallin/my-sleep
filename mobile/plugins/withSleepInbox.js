const { withAndroidManifest, withDangerousMod } = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");

module.exports = function withSleepInbox(config) {
  config = withAndroidManifest(config, (c) => {
    const root = c.modResults.manifest;
    const queries = (root.queries ??= [{}])[0];
    const packages = (queries.package ??= []);
    const sender = "com.withings.wiscale2.mysleep";
    if (!packages.some((p) => p.$["android:name"] === sender))
      packages.push({ $: { "android:name": sender } });
    const providers = (root.application[0].provider ??= []);
    const name = "com.kalenwallin.mysleep.SleepInbox";
    if (!providers.some((p) => p.$["android:name"] === name))
      providers.push({
        $: {
          "android:name": name,
          "android:authorities": "com.kalenwallin.mysleep.withings",
          "android:exported": "true",
        },
      });
    return c;
  });
  return withDangerousMod(config, [
    "android",
    async (c) => {
      const dir = path.join(
        c.modRequest.platformProjectRoot,
        "app/src/main/java/com/kalenwallin/mysleep",
      );
      fs.mkdirSync(dir, { recursive: true });
      fs.copyFileSync(path.join(__dirname, "SleepInbox.kt"), path.join(dir, "SleepInbox.kt"));
      return c;
    },
  ]);
};
