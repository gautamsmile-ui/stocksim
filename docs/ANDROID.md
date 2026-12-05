# StockSim for Android

The Android app is the same app as the website, packaged with [Capacitor](https://capacitorjs.com/).
It lives in `frontend/android/` and is built by GitHub Actions (`.github/workflows/android.yml`).
Market data is downloaded from the published website, and each person's profile and portfolio
are stored on their phone.

## 1. Try it on your phone (no setup)

Every push to `main` builds a test APK and attaches it to the **android-latest** release:

<https://github.com/gautamsmile-ui/stocksim/releases/tag/android-latest>

Open that page on your Android phone, download `StockSim-…-debug.apk`, and allow your browser to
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
contains `StockSim-1.0.N.aab`, the signed bundle for Google Play.

## 3. Publish on Google Play

1. Create a developer account at <https://play.google.com/console> (one-time US$25, identity check).
2. **Create app**: name *StockSim – Virtual Stock Market*, type *App*, *Free*.
3. New personal developer accounts must run a **closed test with at least 12 testers for 14 days**
   before production access. Upload the `.aab` to *Testing → Closed testing*, add testers' Gmail
   addresses, and share the opt-in link with friends.
4. Fill in *App content*:
   - Privacy policy: `https://gautamsmile-ui.github.io/stocksim/privacy.html`
   - Ads: **No ads**
   - Data safety: **No data collected or shared** (everything stays on the device; data is not sent off the device).
   - Target audience: 13+ (avoid "children" unless you want the Families policy requirements).
   - Content rating questionnaire: category *Reference, News, or Educational*; no gambling, no real-money features.
   - Financial features declaration: the app provides **none** of the listed financial services (it's a simulator).
5. Store listing (text below), icon `frontend/assets/icon-only.png` (resize to 512×512),
   feature graphic `frontend/assets/store-feature.png` (1024×500), and at least 2 phone screenshots.
6. After the 14-day test, apply for production and roll out.

Each new push builds a new `.aab` with a higher version code (the workflow run number), so you can upload updates directly.

### Store listing text

**Short description (max 80 chars)**
> Learn investing risk-free: 100,000 virtual points, real NSE prices, no real money.

**Full description**
> StockSim is a stock market simulator. Start with 100,000 virtual points and build a portfolio of Indian
> and U.S. stocks and market indexes, without risking a single rupee.
>
> • Real end-of-day prices for 1,700+ NSE stocks, plus NIFTY 50, NIFTY Bank, NIFTY IT and more
> • Long-term charts adjusted for splits, bonuses and demergers
> • Buy and sell any amount, even fractions of a share
> • Track profit and loss, allocation and your full transaction history
> • Reset your portfolio any time and try a new strategy
> • Dark mode
>
> Important: StockSim uses virtual points only. There is no real money, no brokerage account, no payments and
> no withdrawals. U.S. stock and international index prices are simulated and clearly labelled. Nothing in the
> app is investment advice.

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
