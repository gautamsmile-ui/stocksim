# StockSprout for Android

The Android app is the same app as the website, packaged with [Capacitor](https://capacitorjs.com/).
It lives in `frontend/android/` and is built by GitHub Actions (`.github/workflows/android.yml`).
Market data is downloaded from the published website, and each person's profile and portfolio
are stored on their phone.

## 1. Try it on your phone (no setup)

Every push to `main` builds a test APK and attaches it to the **android-latest** release:

<https://github.com/gautamsmile-ui/stocksim/releases/tag/android-latest>

Open that page on your Android phone, download `StockSprout-…-debug.apk`, and allow your browser to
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
contains `StockSprout-1.0.N.aab`, the signed bundle for Google Play.

## 3. Publish on Google Play

1. Create a developer account at <https://play.google.com/console> (one-time US$25, identity check).
2. **Create app**: name *StockSprout – Investing for Kids*, type *App*, *Free*.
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
The Android package name is `io.github.gautamsmileui.stocksprout`; it can never change after the first upload.

### Store listing text

**Short description (80 chars max):**
> Learn investing with pretend coins and real stock prices. Made for kids!

**Full description:**
> StockSprout is an investing game for kids. Start with 100,000 pretend coins and grow your own money garden by
> buying shares of companies you know: Apple, Nike, Disney, Roblox, Maggi-maker Nestlé India, TCS and 2,000 more.
>
> • Real prices from India and the U.S., updated every trading day, plus indexes like NIFTY 50, SENSEX and S&P 500
> • See how prices moved in the last day, week, year or all the way back to 2000
> • Sell for a profit and celebrate! The app shows exactly how much you made and why
> • Short lessons with quizzes: what a stock is, profit and loss, diversification, indexes and more
> • Companies kids recognise, explained in simple words
> • No ads, no payments, no chat. Profiles are just a nickname, saved on the device
> • Light and dark mode
>
> For parents and teachers: StockSprout uses pretend coins only. There is no real money, no brokerage account and
> nothing to buy. It's a safe way for children to learn how investing works and to talk about money together.
> Nothing in the app is investment advice.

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
