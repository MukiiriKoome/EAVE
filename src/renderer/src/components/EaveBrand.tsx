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
 * Official Eave monochrome brand mark from `src/assets/eave-mark.svg`.
 * Renders an open acoustic ring enclosing five balanced equalizer bars using `currentColor`.
 */
export function EaveMark({
  size = 18,
  className = "",
}: {
  size?: number;
  className?: string;
}): JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="236 236 552 552"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <g fill="none" stroke="currentColor" strokeLinecap="round">
        <path
          d="M688.1 388.7 A215 215 0 1 0 688.1 635.3"
          strokeWidth="76"
          transform="rotate(22 512 512)"
        />
        <line x1="380" y1="484" x2="380" y2="540" strokeWidth="36" />
        <line x1="440" y1="450" x2="440" y2="574" strokeWidth="36" />
        <line x1="500" y1="396" x2="500" y2="628" strokeWidth="36" />
        <line x1="560" y1="410" x2="560" y2="614" strokeWidth="36" />
        <line x1="620" y1="456" x2="620" y2="568" strokeWidth="36" />
      </g>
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
        ? "h-[34px] w-[34px] rounded-[10px]"
        : "h-[26px] w-[26px] rounded-lg";
  const iconSize = size === "xs" ? 14 : size === "md" ? 20 : 18;
  return (
    <div
      className={`grid shrink-0 place-items-center bg-accent-tint text-accent-text ${box}`}
      aria-hidden="true"
    >
      <EaveMark size={iconSize} />
    </div>
  );
}

/**
 * Full Eave application icon (`src/assets/eave-icon.svg`).
 * Reserved for hero displays (64–96px) in Onboarding and About views.
 */
export function EaveAppIcon({
  size = 64,
  className = "",
}: {
  size?: number;
  className?: string;
}): JSX.Element {
  return (
    <img
      src="./eave-icon.svg"
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={className}
    />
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
