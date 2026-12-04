import type { EaveApi } from "@shared/api";

declare global {
  interface Window {
    eave: EaveApi;
  }
}

export {};
