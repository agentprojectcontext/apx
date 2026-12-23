// `npm run test:android`: the native voice's own unit tests (modules/apx-voice, Kotlin on the JVM, no phone). A computer
// without the Android tools skips them and says so. In CI one step runs them, with APX_ANDROID_TESTS=required: there,
// not being able to is a failure.
import { androidSdk, gradle, javaHome } from "./android-gradle.mjs";

const required = process.env.APX_ANDROID_TESTS === "required";
if (process.env.CI && !required) {
  console.error("SKIPPED here: the Android unit tests have a CI step of their own.");
  process.exit(0);
}
const java = javaHome();
const missing = [
  process.platform === "win32" && "macOS or Linux",
  !androidSdk() && "the Android SDK (ANDROID_HOME)",
  !java && "JDK 17 or 21",
].filter(Boolean);
if (missing.length) {
  console.error(`${required ? "Failed" : "SKIPPED"}: the Android unit tests need ${missing.join(" and ")}.`);
  process.exit(required ? 1 : 0);
}
gradle(java, [":apx-voice:testReleaseUnitTest"]);
