import { useEffect } from "react";
import type { ThemeMode } from "@shared/types";
import {
  ArrowLeft,
  ArrowUp,
  Copy,
  ICON_STROKE,
  PictureInPicture2,
  RefreshCw,
  SlidersHorizontal,
  X,
  Zap,
  AppWindow,
} from "./icons";

/**
 * Minimal geometric Eave brand mark: an open acoustic ring.
 * Crisp at 14px–24px in title bars, overlays, and docks without cliché tropes.
 */
export function EaveMark({
  size = 16,
  className = "",
}: {
  size?: number;
  className?: string;
}): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <circle
        cx="12"
        cy="12"
        r="7.5"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeDasharray="39.5 7.7"
        transform="rotate(-58 12 12)"
      />
    </svg>
  );
}

/** Brand tile container matching Eave's header and empty-state treatment. */
export function EaveBrandTile({
  size = "sm",
}: {
  size?: "xs" | "sm" | "md";
}): JSX.Element {
  const box =
    size === "xs"
      ? "h-5 w-5 rounded-md"
      : size === "md"
        ? "h-8 w-8 rounded-[10px]"
        : "h-[26px] w-[26px] rounded-lg";
  const iconSize = size === "xs" ? 13 : size === "md" ? 18 : 15;
  return (
    <div
      className={`grid shrink-0 place-items-center bg-accent-tint text-accent-text ${box}`}
      aria-hidden="true"
    >
      <EaveMark size={iconSize} />
    </div>
  );
}

/** Applies the persisted theme ("dark" | "light" | "system") to documentElement. */
export function useApplyTheme(mode: ThemeMode | undefined): void {
  useEffect(() => {
    const root = document.documentElement;
    const effective = mode ?? "dark";

    if (effective !== "system") {
      root.setAttribute("data-theme", effective);
      return;
    }

    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = (): void => {
      root.setAttribute("data-theme", mq.matches ? "dark" : "light");
    };
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [mode]);
}

/* Uniform Lucide-backed icon adapters preserving existing imports cleanly. */

export function IconSettings({ size = 16 }: { size?: number }): JSX.Element {
  return <SlidersHorizontal size={size} strokeWidth={ICON_STROKE} aria-hidden="true" />;
}

export function IconOverlay({ size = 16 }: { size?: number }): JSX.Element {
  return <PictureInPicture2 size={size} strokeWidth={ICON_STROKE} aria-hidden="true" />;
}

export function IconCopy({ size = 14 }: { size?: number }): JSX.Element {
  return <Copy size={size} strokeWidth={ICON_STROKE} aria-hidden="true" />;
}

export function IconRefresh({ size = 14 }: { size?: number }): JSX.Element {
  return <RefreshCw size={size} strokeWidth={ICON_STROKE} aria-hidden="true" />;
}

export function IconSpark({ size = 14 }: { size?: number }): JSX.Element {
  return <Zap size={size} strokeWidth={ICON_STROKE} aria-hidden="true" />;
}

export function IconArrowUp({ size = 14 }: { size?: number }): JSX.Element {
  return <ArrowUp size={size} strokeWidth={ICON_STROKE} aria-hidden="true" />;
}

export function IconClose({ size = 14 }: { size?: number }): JSX.Element {
  return <X size={size} strokeWidth={ICON_STROKE} aria-hidden="true" />;
}

export function IconBack({ size = 15 }: { size?: number }): JSX.Element {
  return <ArrowLeft size={size} strokeWidth={ICON_STROKE} aria-hidden="true" />;
}

export function IconWindow({ size = 14 }: { size?: number }): JSX.Element {
  return <AppWindow size={size} strokeWidth={ICON_STROKE} aria-hidden="true" />;
}
