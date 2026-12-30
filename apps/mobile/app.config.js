// app.json holds the app; this adds what follows the version or the build's environment (see README › Release build).
const { phoneLink: phoneLinkOf } = require("./plugins/phone-link.js");
const { versionCode } = require("./plugins/version-code.js");

module.exports = ({ config: base }) => {
  // A local build can name its version (APX_VERSION=2.3.0) without editing app.json; CI writes app.json from the tag.
  const config = { ...base, version: process.env.APX_VERSION?.trim() || base.version };
  if (process.env.APX_TINY_DIR && process.env.APX_TINY_IN_PLACE !== "1") {
    config.name = "APX Tiny";
    config.scheme = "apxtiny";
    config.android = { ...config.android, package: "dev.apx.mobile.tiny" };
  }
  const build = versionCode(config.version);
  const projectId = process.env.APX_EAS_PROJECT_ID?.trim();
  const phoneLink = phoneLinkOf(process.env);
  const googleServices = process.env.APX_GOOGLE_SERVICES_FILE?.trim();
  return {
    ...config,
    ios: { ...config.ios, buildNumber: String(build) },
    android: {
      ...config.android,
      versionCode: build,
      ...(googleServices ? { googleServicesFile: googleServices } : {}),
    },
    extra: {
      ...config.extra,
      ...(phoneLink ? { phoneLink } : {}),
      ...(projectId ? { eas: { ...config.extra?.eas, projectId } } : {}),
    },
    plugins: [...(config.plugins ?? []), "./plugins/with-android-abis.js", "./plugins/with-car-mode.js"],
  };
};
