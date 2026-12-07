// Run after `tauri android init`. Applies Veyra's Android requirements to the
// generated project. Safe to run repeatedly: every edit is guarded and the
// Python source is copied only when it changes.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";

const generatedRoot = "src-tauri/gen/android";
const appRoot = `${generatedRoot}/app`;
const manifestPath = `${appRoot}/src/main/AndroidManifest.xml`;
const appGradlePath = existsSync(`${appRoot}/build.gradle.kts`)
? `${appRoot}/build.gradle.kts`
: `${appRoot}/build.gradle`;
const rootGradlePath = existsSync(`${generatedRoot}/build.gradle.kts`)
? `${generatedRoot}/build.gradle.kts`
: `${generatedRoot}/build.gradle`;
const settingsPath = existsSync(`${generatedRoot}/settings.gradle.kts`)
? `${generatedRoot}/settings.gradle.kts`
: `${generatedRoot}/settings.gradle`;

const MIN_SDK = 24;
const COMPILE_API = 36;
const TARGET_API = 37;
const PYTHON_VERSION = "3.12";
const CHAQUOPY_VERSION = "17.2.0";
const YTDLP_VERSION = "2026.12.6";
const CERTIFI_VERSION = "2026.10.23";

function fail(message) {
  console.error(`Android project patch failed: ${message}`);
  process.exit(1);
}

function readRequired(path) {
  if (!existsSync(path)) fail(`missing ${path}; run "npm run tauri android init -- --ci" first`);
  return readFileSync(path, "utf8");
}

function writeIfChanged(path, before, after, label) {
  if (before === after) return false;
  writeFileSync(path, after);
  console.log(label);
  return true;
}

function addToPluginsBlock(source, line, description) {
  if (source.includes(line)) return source;
  const match = source.match(/plugins\s*\{/);
    if (!match || match.index === undefined) fail(`could not find a plugins block while ${description}`);
    const insertAt = match.index + match[0].length;
    return `${source.slice(0, insertAt)}\n    ${line}${source.slice(insertAt)}`;
  }

  function hasPluginDeclaration(source, pluginId) {
    const block = source.match(/plugins\s*\{([\s\S]*?)\n\}/);
    return Boolean(block && block[1].includes(pluginId));
  }

  function ensureMavenCentral(settings) {
    if (/pluginManagement\s*\{[\s\S]*?repositories\s*\{[\s\S]*?mavenCentral\s*\(/.test(settings)) {
      return settings;
    }

    if (/pluginManagement\s*\{/.test(settings)) {
      if (/pluginManagement\s*\{[\s\S]*?repositories\s*\{/.test(settings)) {
        return settings.replace(
          /(pluginManagement\s*\{[\s\S]*?repositories\s*\{)/,
            "$1\n        mavenCentral()",
        );
          }
          return settings.replace(
            /pluginManagement\s*\{/,
              "pluginManagement {\n    repositories {\n        google()\n        mavenCentral()\n        gradlePluginPortal()\n    }",
          );
            }

            return `pluginManagement {\n    repositories {\n        google()\n        mavenCentral()\n        gradlePluginPortal()\n    }\n}\n\n${settings}`;
          }

          let manifest = readRequired(manifestPath);
          if (!manifest.includes("android.permission.INTERNET")) {
            const next = manifest.replace(
              /<manifest\b[^>]*>/,
              (open) => `${open}\n    <uses-permission android:name="android.permission.INTERNET" />`,
            );
            if (next === manifest) fail(`could not find the manifest root element in ${manifestPath}`);
        manifest = next;
        writeIfChanged(manifestPath, readFileSync(manifestPath, "utf8"), manifest, "Added INTERNET permission.");
          }

          let appGradle = readRequired(appGradlePath);
          const minSdkMatch = appGradle.match(/(minSdk(?:Version)?\s*(?:=\s*)?)(\d+)/);
          if (!minSdkMatch) fail(`could not find minSdk in ${appGradlePath}`);
        if (Number(minSdkMatch[2]) < MIN_SDK) {
          appGradle = appGradle.replace(minSdkMatch[0], `${minSdkMatch[1]}${MIN_SDK}`);
          console.log(`Raised minSdk to ${MIN_SDK}.`);
        }

        for (const [setting, minimum] of [["compileSdk", COMPILE_API], ["targetSdk", TARGET_API]]) {
          const match = appGradle.match(new RegExp(`(${setting}\\s*(?:=\\s*)?)(\\d+)`));
          if (!match) fail(`could not find ${setting} in ${appGradlePath}; Tauri CLI 2.12.x should generate it`);
        if (Number(match[2]) < minimum) {
          appGradle = appGradle.replace(match[0], `${match[1]}${minimum}`);
          console.log(`Raised ${setting} to Android API ${minimum}.`);
        }
        }

        const appIsKotlinDsl = appGradlePath.endsWith(".kts");
        const chaquopyApplyLine = appIsKotlinDsl
        ? 'id("com.chaquo.python")'
        : "id 'com.chaquo.python'";
        if (!appGradle.includes("com.chaquo.python")) {
          const appPlugin = /id\s*\(?\s*["']com\.android\.application["']\s*\)?[^\n]*/;
          if (!appPlugin.test(appGradle)) {
            fail(`could not find com.android.application in ${appGradlePath}`);
          }
          appGradle = appGradle.replace(appPlugin, (line) => `${line}\n    ${chaquopyApplyLine}`);
          console.log("Applied the Chaquopy plugin to the Android app module.");
        }

        // Keep the Python runtime and package versions reproducible. The module-level
        // Chaquopy block is appended as a separate top-level DSL block.
        if (appGradle.includes("chaquopy {")) {
          appGradle = appGradle
          .replace(/install\s*\(?["']yt-dlp["']\)?/g, `install("yt-dlp==${YTDLP_VERSION}")`)
          .replace(/install\s*\(?["']certifi["']\)?/g, `install("certifi==${CERTIFI_VERSION}")`);
        } else {
          appGradle += appIsKotlinDsl
          ? `\n\nchaquopy {\n    defaultConfig {\n        version = "${PYTHON_VERSION}"\n        pip {\n            install("yt-dlp==${YTDLP_VERSION}")\n            install("certifi==${CERTIFI_VERSION}")\n        }\n    }\n}\n`
          : `\n\nchaquopy {\n    defaultConfig {\n        version = "${PYTHON_VERSION}"\n        pip {\n            install "yt-dlp==${YTDLP_VERSION}"\n            install "certifi==${CERTIFI_VERSION}"\n        }\n    }\n}\n`;
          console.log(`Configured Python ${PYTHON_VERSION}, yt-dlp ${YTDLP_VERSION}, and certifi ${CERTIFI_VERSION}.`);
        }

        // Python 3.12 is supported only on 64-bit ABIs. Keep the initial APK ARM64-only.
        if (!/abiFilters[^\n]*arm64-v8a/.test(appGradle)) {
          appGradle += appIsKotlinDsl
          ? `\nandroid {\n    defaultConfig {\n        ndk { abiFilters += listOf("arm64-v8a") }\n    }\n}\n`
          : `\nandroid {\n    defaultConfig {\n        ndk { abiFilters "arm64-v8a" }\n    }\n}\n`;
          console.log("Restricted the initial Android package to arm64-v8a.");
        }

        writeIfChanged(appGradlePath, readFileSync(appGradlePath, "utf8"), appGradle, "Updated app Gradle configuration.");

        let rootGradle = readRequired(rootGradlePath);
        const rootIsKotlinDsl = rootGradlePath.endsWith(".kts");
        const chaquopyDeclaration = rootIsKotlinDsl
        ? `id("com.chaquo.python") version "${CHAQUOPY_VERSION}" apply false`
        : `id 'com.chaquo.python' version '${CHAQUOPY_VERSION}' apply false`;
        // Migrate the previous classpath-based patch if this generated project was
        // already patched by an earlier Veyra revision.
        rootGradle = rootGradle.replace(/^\s*classpath\s*\(?["']com\.chaquo\.python:gradle:[^"']+["']\)?\s*;?\s*$/gm, "");
        if (hasPluginDeclaration(rootGradle, "com.chaquo.python")) {
          rootGradle = rootGradle.replace(
            /id\s*\(?\s*["']com\.chaquo\.python["'][^\n]*/,
                    chaquopyDeclaration,
            );
        } else {
          rootGradle = addToPluginsBlock(rootGradle, chaquopyDeclaration, "declaring the Chaquopy plugin");
        }
        writeIfChanged(rootGradlePath, readFileSync(rootGradlePath, "utf8"), rootGradle, "Declared Chaquopy in the root plugins block.");

        let settings = readRequired(settingsPath);
        const patchedSettings = ensureMavenCentral(settings);
        writeIfChanged(settingsPath, settings, patchedSettings, "Ensured mavenCentral() is available for Gradle plugins.");

        const pythonSource = "src-tauri/plugins/veyra-android/python/veyra_ytdlp.py";
        const pythonTarget = `${appRoot}/src/main/python/veyra_ytdlp.py`;
        if (!existsSync(pythonSource)) fail(`missing ${pythonSource}`);
        mkdirSync(`${appRoot}/src/main/python`, { recursive: true });
        const sourceText = readFileSync(pythonSource, "utf8");
        const targetText = existsSync(pythonTarget) ? readFileSync(pythonTarget, "utf8") : null;
        if (sourceText !== targetText) {
          copyFileSync(pythonSource, pythonTarget);
          console.log("Copied the embedded yt-dlp Python bridge.");
        }

        console.log("Android project patch completed.");
