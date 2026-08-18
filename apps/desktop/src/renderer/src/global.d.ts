import type { ShowOSDesktopApi } from "../../shared/desktop-api";

declare global {
  interface Window {
    showOS?: ShowOSDesktopApi;
  }
}

export {};
