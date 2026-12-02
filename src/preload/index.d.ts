import type { KeetApi } from "@shared/api";

declare global {
  interface Window {
    keet: KeetApi;
  }
}

export {};
