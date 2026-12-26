import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.ionstorm.game",
  appName: "离子风暴",
  webDir: "dist/client",
  android: {
    allowMixedContent: false,
  },
};

export default config;
