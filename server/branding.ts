export interface BrandSpec {
  appName: string;
  tagline: string;
  primaryColor: string;
  secondaryColor: string;
  backgroundColor: string;
  iconStyle: 'geometric' | 'monogram' | 'emblem' | 'minimal';
  logoSvg: string;
  packageId: string;
  slug: string;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildDefaultLogoSvg(
  appName: string,
  primaryColor: string,
  secondaryColor: string,
  backgroundColor: string,
  iconStyle: BrandSpec['iconStyle'] = 'geometric'
): string {
  const initial = escapeXml((appName.trim()[0] || 'A').toUpperCase());
  const second = escapeXml((appName.trim()[1] || '').toUpperCase());
  const monogram = second ? `${initial}${second}` : initial;

  if (iconStyle === 'monogram') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" fill="none">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="128" y2="128" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="${escapeXml(primaryColor)}"/>
      <stop offset="100%" stop-color="${escapeXml(secondaryColor)}"/>
    </linearGradient>
  </defs>
  <rect width="128" height="128" rx="28" fill="${escapeXml(backgroundColor)}"/>
  <rect x="10" y="10" width="108" height="108" rx="22" fill="url(#bgGrad)" opacity="0.16" stroke="url(#bgGrad)" stroke-width="2.5"/>
  <text x="64" y="76" text-anchor="middle" font-family="Plus Jakarta Sans, system-ui, sans-serif" font-weight="800" font-size="44" fill="#F8FAFC" letter-spacing="-1">${monogram}</text>
</svg>`;
  }

  if (iconStyle === 'emblem') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" fill="none">
  <defs>
    <linearGradient id="emGrad" x1="16" y1="16" x2="112" y2="112" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="${escapeXml(primaryColor)}"/>
      <stop offset="100%" stop-color="${escapeXml(secondaryColor)}"/>
    </linearGradient>
  </defs>
  <rect width="128" height="128" rx="30" fill="${escapeXml(backgroundColor)}"/>
  <polygon points="64,20 104,42 104,86 64,108 24,86 24,42" fill="url(#emGrad)" opacity="0.22" stroke="url(#emGrad)" stroke-width="3"/>
  <polygon points="64,34 90,49 90,79 64,94 38,79 38,49" fill="url(#emGrad)"/>
  <circle cx="64" cy="64" r="10" fill="${escapeXml(backgroundColor)}"/>
</svg>`;
  }

  if (iconStyle === 'minimal') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" fill="none">
  <rect width="128" height="128" rx="28" fill="${escapeXml(backgroundColor)}"/>
  <circle cx="52" cy="64" r="24" fill="${escapeXml(primaryColor)}"/>
  <circle cx="76" cy="64" r="24" fill="${escapeXml(secondaryColor)}" opacity="0.85"/>
</svg>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" fill="none">
  <defs>
    <linearGradient id="geoGrad" x1="18" y1="18" x2="110" y2="110" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="${escapeXml(primaryColor)}"/>
      <stop offset="100%" stop-color="${escapeXml(secondaryColor)}"/>
    </linearGradient>
  </defs>
  <rect width="128" height="128" rx="28" fill="${escapeXml(backgroundColor)}"/>
  <path d="M64 22L102 98H80L64 64L48 98H26L64 22Z" fill="url(#geoGrad)"/>
  <path d="M51 82H77" stroke="#F8FAFC" stroke-width="6" stroke-linecap="round"/>
</svg>`;
}

export interface GeneratedBrandAssets {
  files: Array<{ path: string; language: string; content: string }>;
}

export function sanitizeSvg(svg: string): string {
  return svg
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(['"])[\s\S]*?\1/gi, '')
    .replace(/javascript:/gi, '');
}

export function generateWebAndAndroidBrandFiles(brand: BrandSpec): GeneratedBrandAssets {
  const rawSvg = brand.logoSvg && brand.logoSvg.includes('<svg')
    ? brand.logoSvg
    : buildDefaultLogoSvg(
        brand.appName,
        brand.primaryColor,
        brand.secondaryColor,
        brand.backgroundColor,
        brand.iconStyle
      );
  const svgContent = sanitizeSvg(rawSvg);

  const webManifest = JSON.stringify(
    {
      name: brand.appName,
      short_name: brand.appName.slice(0, 16),
      description: brand.tagline,
      start_url: '/',
      display: 'standalone',
      background_color: brand.backgroundColor,
      theme_color: brand.primaryColor,
      icons: [
        { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml' },
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
        { src: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
      ],
    },
    null,
    2
  );

  const androidManifest = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <uses-permission android:name="android.permission.INTERNET" />
  <application
      android:allowBackup="true"
      android:icon="@mipmap/ic_launcher"
      android:roundIcon="@mipmap/ic_launcher_round"
      android:label="@string/app_name"
      android:supportsRtl="true"
      android:theme="@style/AppTheme">
    <activity
        android:name=".MainActivity"
        android:exported="true"
        android:launchMode="singleTask"
        android:theme="@style/AppTheme.NoActionBarLaunch">
      <intent-filter>
        <action android:name="android.intent.action.MAIN" />
        <category android:name="android.intent.category.LAUNCHER" />
      </intent-filter>
    </activity>
  </application>
</manifest>
`;

  const stringsXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
  <string name="app_name">${escapeXml(brand.appName)}</string>
  <string name="title_activity_main">${escapeXml(brand.appName)}</string>
  <string name="package_name">${escapeXml(brand.packageId)}</string>
  <string name="custom_url_scheme">${escapeXml(brand.slug)}</string>
</resources>
`;

  const icLauncherXml = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
  <background android:drawable="@color/ic_launcher_background" />
  <foreground android:drawable="@drawable/ic_launcher_foreground" />
</adaptive-icon>
`;

  const icLauncherColorsXml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
  <color name="ic_launcher_background">${escapeXml(brand.backgroundColor)}</color>
  <color name="colorPrimary">${escapeXml(brand.primaryColor)}</color>
  <color name="colorAccent">${escapeXml(brand.secondaryColor)}</color>
</resources>
`;

  const icLauncherForegroundVector = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
  <path
      android:fillColor="${escapeXml(brand.primaryColor)}"
      android:pathData="M54,24 L82,80 L67,80 L54,52 L41,80 L26,80 Z" />
  <path
      android:strokeColor="#F8FAFC"
      android:strokeWidth="4.5"
      android:strokeLineCap="round"
      android:pathData="M43,68 L65,68" />
</vector>
`;

  const splashXml = `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
  <item android:drawable="@color/ic_launcher_background" />
  <item
      android:width="128dp"
      android:height="128dp"
      android:gravity="center"
      android:drawable="@drawable/ic_launcher_foreground" />
</layer-list>
`;

  const capacitorConfig = `import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: '${brand.packageId}',
  appName: '${brand.appName.replace(/'/g, "\\'")}',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1800,
      backgroundColor: '${brand.backgroundColor}',
      showSpinner: false,
    },
  },
};

export default config;
`;

  const androidRootGradle = `buildscript {
    repositories {
        google()
        mavenCentral()
    }
    dependencies {
        classpath 'com.android.tools.build:gradle:8.5.2'
    }
}

allprojects {
    repositories {
        google()
        mavenCentral()
    }
}
`;

  const androidSettingsGradle = `include ':app'
rootProject.name = "${brand.appName.replace(/"/g, '\\"')}"
`;

  const androidAppGradle = `apply plugin: 'com.android.application'

android {
    namespace "${brand.packageId}"
    compileSdk 34

    defaultConfig {
        applicationId "${brand.packageId}"
        minSdk 24
        targetSdk 34
        versionCode 1
        versionName "1.0.0"
    }

    buildTypes {
        release {
            minifyEnabled false
            proguardFiles getDefaultProguardFile('proguard-android-optimize.txt'), 'proguard-rules.pro'
        }
    }
}

dependencies {
    implementation 'androidx.appcompat:appcompat:1.7.0'
    implementation 'androidx.webkit:webkit:1.11.0'
}
`;

  const githubBuildApkWorkflow = `name: Build Android APK (${brand.appName})

on:
  push:
    branches: [ main, master ]
  workflow_dispatch:

jobs:
  build-apk:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout source
        uses: actions/checkout@v4

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: '20'

      - name: Install dependencies & build Web bundle
        run: |
          if [ -f package.json ]; then
            npm install
            npm run build || echo "Using prebuilt preview/index.html"
          fi
          mkdir -p dist
          if [ ! -f dist/index.html ] && [ -f preview/index.html ]; then
            cp preview/index.html dist/index.html
          fi

      - name: Setup Java 17
        uses: actions/setup-java@v4
        with:
          distribution: 'temurin'
          java-version: '17'

      - name: Setup Android SDK & Gradle
        uses: android-actions/setup-android@v3

      - name: Sync Capacitor & Assemble Debug APK
        run: |
          if [ -f node_modules/.bin/cap ]; then
            npx cap sync android
          fi
          cd android
          if [ ! -f gradlew ]; then
            gradle wrapper
          fi
          chmod +x gradlew
          ./gradlew assembleDebug --no-daemon

      - name: Upload APK Artifact
        uses: actions/upload-artifact@v4
        with:
          name: ${brand.slug || 'assane-app'}-debug-apk
          path: android/app/build/outputs/apk/debug/app-debug.apk
          retention-days: 30
`;

  return {
    files: [
      { path: 'public/favicon.svg', language: 'xml', content: svgContent },
      { path: 'public/manifest.webmanifest', language: 'json', content: webManifest },
      { path: 'capacitor.config.ts', language: 'ts', content: capacitorConfig },
      { path: 'android/build.gradle', language: 'gradle', content: androidRootGradle },
      { path: 'android/settings.gradle', language: 'gradle', content: androidSettingsGradle },
      { path: 'android/app/build.gradle', language: 'gradle', content: androidAppGradle },
      { path: 'android/app/src/main/AndroidManifest.xml', language: 'xml', content: androidManifest },
      { path: 'android/app/src/main/res/values/strings.xml', language: 'xml', content: stringsXml },
      { path: 'android/app/src/main/res/values/ic_launcher_background.xml', language: 'xml', content: icLauncherColorsXml },
      { path: 'android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml', language: 'xml', content: icLauncherXml },
      { path: 'android/app/src/main/res/mipmap-anydpi-v26/ic_launcher_round.xml', language: 'xml', content: icLauncherXml },
      { path: 'android/app/src/main/res/drawable/ic_launcher_foreground.xml', language: 'xml', content: icLauncherForegroundVector },
      { path: 'android/app/src/main/res/drawable/splash.xml', language: 'xml', content: splashXml },
      { path: '.github/workflows/build-apk.yml', language: 'yaml', content: githubBuildApkWorkflow },
    ],
  };
}
