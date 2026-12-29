# Dyscalc for Android

The Android app is the same app as the website, packaged with [Capacitor](https://capacitorjs.com/).
It lives in `frontend/android/` and is built by GitHub Actions (`.github/workflows/android.yml`).
Market data is downloaded from the published website, and each person's profile and portfolio
are stored on their phone.

## 1. Try it on your phone (no setup)

Every push to `main` builds a test APK and attaches it to the **android-latest** release:

<https://github.com/gautamsmile-ui/stocksim/releases/tag/android-latest>

Open that page on your Android phone, download `Dyscalc-…-debug.apk`, and allow your browser to
"install unknown apps" when Android asks. It's a debug build, fine for testing but not for the Play Store.

## 2. Create your upload key (once)

Google Play needs every release signed with *your* key. Make one on any computer with Java installed
(Android Studio includes it):

```bash
keytool -genkeypair -v -keystore stocksim-upload.jks -alias stocksim -keyalg RSA -keysize 2048 -validity 10000
```

Pick a strong password and **back the file up** (password manager, cloud drive). If you lose it you
can ask Google to reset the upload key, but it's a hassle. Never commit it to git.

Then add four repository secrets in GitHub → *Settings → Secrets and variables → Actions → New repository secret*:

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | output of `base64 -w0 stocksim-upload.jks` (macOS: `base64 -i stocksim-upload.jks`) |
| `ANDROID_KEYSTORE_PASSWORD` | the keystore password |
| `ANDROID_KEY_ALIAS` | `stocksim` |
| `ANDROID_KEY_PASSWORD` | the key password (same as the keystore password if you pressed Enter) |

Run the **Android app** workflow again (Actions → Android app → Run workflow). The release then also
contains `Dyscalc-1.0.N.aab`, the signed bundle for Google Play.

## 3. Publish on Google Play

1. Create a developer account at <https://play.google.com/console> (one-time US$25, identity check).
2. **Create app**: name *Dyscalc – Stock Practice for Dyscalculia*, type *App*, *Free*.
3. New personal developer accounts must run a **closed test with at least 12 testers for 14 days**
   before production access. Upload the `.aab` to *Testing → Closed testing*, add testers' Gmail
   addresses (parents of friends, classmates' families…), and share the opt-in link.
4. Fill in *App content*:
   - Privacy policy: `https://gautamsmile-ui.github.io/stocksim/privacy.html`
   - Ads: **No ads**
   - Data safety: **No data collected or shared** (everything stays on the device; nothing is sent off the device).
   - **Target audience**: because this is a kids' app, pick the age groups you want (e.g. *9–12* and *13–15*,
     plus older if you like). Choosing any group under 13 puts the app in Google Play's **Families program**:
     - the app must follow the [Families policy](https://support.google.com/googleplay/android-developer/answer/9893335):
       no ads (✓), no tracking SDKs (✓), no personal data collection (✓ — profiles are a nickname on the device),
       content suitable for children (✓);
     - you'll answer a few extra questions and the review can take a little longer.
     - Optionally apply for the *Teacher Approved* badge later.
   - Content rating questionnaire: category *Reference, News, or Educational*; no gambling, no real-money features,
     no user-to-user communication.
   - Financial features declaration: the app provides **none** of the listed financial services (it's a practice game).
5. Store listing (text below), icon `frontend/assets/icon-only.png` (resize to 512×512),
   feature graphic `frontend/assets/store-feature.png` (1024×500), and at least 2 phone screenshots.
6. After the 14-day test, apply for production and roll out.

Each new push builds a new `.aab` with a higher version code (the workflow run number), so you can upload updates directly.
The Android package name is `io.github.gautamsmileui.stocksim`; it can never change after the first upload.

### Store listing text

**Short description (80 chars max):**
> Stock market practice for dyscalculia: changes in words, not percentages.

**Full description:**
> Dyscalc lets you practise buying and selling shares with ₹100,000 of pretend money, using real prices
> from India and the USA. It is made for people with dyscalculia and anyone who finds numbers hard.
>
> • No percentages and no plus or minus signs: changes are described in words, like "Went up a little"
>   or "₹4 more for every ₹100"
> • Amounts are rounded to whole rupees, and shares are shown as "about 8 shares" or "part of 1 share"
> • Buy by typing how many rupees to spend; sell all, half or a quarter
> • Real prices for Indian and U.S. companies and indexes like NIFTY 50 and S&P 500
> • Lexend, a font designed for easy reading, plus light and dark mode
> • No ads, no payments. Your profile is saved only on your device
>
> Dyscalc is for practice only. The money is not real and cannot be taken out. Nothing in the app tells
> you what to buy; see "About this app" in the app.

## Building locally (optional)

Needs Node 22, JDK 21 and Android Studio.

```bash
cd frontend
npm ci
npm run build:android   # builds the web app and copies it into android/
npx cap open android    # opens Android Studio; press Run
```

To regenerate icons and splash screens after editing `frontend/assets/*.png`:

```bash
npx @capacitor/assets@4.0.0 generate --android --assetPath assets
```
