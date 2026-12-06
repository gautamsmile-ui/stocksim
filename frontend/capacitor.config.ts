import type { CapacitorConfig } from "@capacitor/cli";

// Android app: the same static build as the GitHub Pages site, bundled into the app.
// Market data is downloaded from the published site (see VITE_DATA_URL in package.json),
// and profiles/portfolios are stored on the device.
const config: CapacitorConfig = {
  appId: "io.github.gautamsmileui.stocksprout",
  appName: "StockSprout",
  webDir: "dist",
  android: {
    allowMixedContent: false,
  },
};

export default config;
