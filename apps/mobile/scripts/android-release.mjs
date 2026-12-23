// `npm run android:release`: the Android release build.
import { resolve } from "node:path";
import { gradle, javaHome, mobile } from "./android-gradle.mjs";

const java = javaHome();
if (!java) {
  console.error(
    "The Android build needs JDK 17 or 21 (a newer default Java fails). Install one (macOS: brew install openjdk@17) or set JAVA_HOME to it.",
  );
  process.exit(1);
}
gradle(java, ["assembleRelease"]);
console.error(`Built: ${resolve(mobile, "android/app/build/outputs/apk/release/app-release.apk")}`);
