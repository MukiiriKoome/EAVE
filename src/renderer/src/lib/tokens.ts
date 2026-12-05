/**
 * Design Token System — Single source of truth for all design decisions.
 * Maps CSS custom properties to semantic TypeScript tokens.
 * Usage: import { tokens } from '@/lib/tokens'; then tokens.color.bg.surface, etc.
 */

export const tokens = {
  /** Color tokens — semantic, not literal */
  color: {
    bg: {
      app: 'var(--color-bg-app)',
      surface: 'var(--color-bg-surface)',
      elevated: 'var(--color-bg-elevated)',
      popover: 'var(--color-bg-popover)',
      subtle: 'var(--color-bg-subtle)',
      accentTint: 'var(--color-bg-accent-tint)',
    },
    text: {
      primary: 'var(--color-text-primary)',
      secondary: 'var(--color-text-secondary)',
      muted: 'var(--color-text-muted)',
      inverse: 'var(--color-text-inverse)',
      onAccent: 'var(--color-text-on-accent)',
      accent: 'var(--color-text-accent)',
    },
    border: {
      subtle: 'var(--color-border-subtle)',
      default: 'var(--color-border-default)',
      strong: 'var(--color-border-strong)',
      focus: 'var(--focus-ring)',
    },
    status: {
      success: 'var(--color-success)',
      warning: 'var(--color-warning)',
      error: 'var(--color-error)',
      accent: 'var(--color-accent)',
    },
    accent: 'var(--color-accent)',
    overlay: 'var(--overlay-rgb)',
    overlayHeader: 'var(--overlay-header-rgb)',
  },

  /** Spacing scale — 4px base unit */
  space: {
    0: 'var(--space-0)',
    1: 'var(--space-1)', // 4px
    2: 'var(--space-2)', // 8px
    3: 'var(--space-3)', // 12px
    4: 'var(--space-4)', // 16px
    5: 'var(--space-5)', // 20px
    6: 'var(--space-6)', // 24px
    8: 'var(--space-8)', // 32px
    10: 'var(--space-10)', // 40px
    12: 'var(--space-12)', // 48px
  },

  /** Border radius scale */
  radius: {
    xs: 'var(--radius-xs)', // 4px
    sm: 'var(--radius-sm)', // 6px
    md: 'var(--radius-md)', // 8px
    lg: 'var(--radius-lg)', // 12px
    xl: 'var(--radius-xl)', // 16px
    '2xl': 'var(--radius-2xl)', // 24px
    full: 'var(--radius-full)', // 9999px
  },

  /** Shadow/elevation scale */
  shadow: {
    sm: 'var(--shadow-sm)',
    md: 'var(--shadow-md)',
    lg: 'var(--shadow-lg)',
    xl: 'var(--shadow-xl)',
    toast: 'var(--shadow-toast)',
    overlay: 'var(--shadow-overlay)',
    popover: 'var(--shadow-popover)',
    dialog: 'var(--shadow-dialog)',
    card: 'var(--shadow-card)',
  },

  /** Typography scale — macOS-aligned */
  type: {
    display: { size: 'var(--text-display)', weight: '600', lineHeight: '1.2' }, // 28px
    title1: { size: 'var(--text-title1)', weight: '600', lineHeight: '1.3' }, // 18px
    title2: { size: 'var(--text-title2)', weight: '600', lineHeight: '1.35' }, // 15px
    title3: { size: 'var(--text-title3)', weight: '600', lineHeight: '1.4' }, // 13px
    body: { size: 'var(--text-body)', weight: '400', lineHeight: '1.5' }, // 13px
    bodyStrong: { size: 'var(--text-body)', weight: '500', lineHeight: '1.5' }, // 13px
    callout: { size: 'var(--text-callout)', weight: '400', lineHeight: '1.5' }, // 12px
    caption1: { size: 'var(--text-caption1)', weight: '400', lineHeight: '1.4' }, // 11px
    caption2: { size: 'var(--text-caption2)', weight: '400', lineHeight: '1.4' }, // 10px
  },

  /** Motion tokens */
  motion: {
    fast: 'var(--transition-fast)', // 120ms
    normal: 'var(--transition-normal)', // 200ms
    slow: 'var(--transition-slow)', // 300ms
  },

  /** Z-index scale */
  zIndex: {
    base: 'var(--z-base)',
    dropdown: 'var(--z-dropdown)',
    sticky: 'var(--z-sticky)',
    overlay: 'var(--z-overlay)',
    modal: 'var(--z-modal)',
    popover: 'var(--z-popover)',
    toast: 'var(--z-toast)',
    tooltip: 'var(--z-tooltip)',
  },

  /** Icon sizes — 4 sizes matching touch targets */
  iconSize: {
    xs: 12,
    sm: 16,
    md: 20,
    lg: 24,
  },

  /** Breakpoints for responsive layout */
  breakpoint: {
    sm: '640px',
    md: '768px',
    lg: '1024px',
    xl: '1280px',
    '2xl': '1536px',
  },

  /** Content width constraints */
  contentWidth: {
    prose: '65ch', // ~780px - for dense content
    form: '612px', // for forms
    narrow: '480px', // for modals
    full: '100%',
  },
} as const;

/** Type helpers for token access */
export type ColorToken = keyof typeof tokens.color;
export type SpaceToken = keyof typeof tokens.space;
export type RadiusToken = keyof typeof tokens.radius;
export type ShadowToken = keyof typeof tokens.shadow;
export type TypeToken = keyof typeof tokens.type;
export type MotionToken = keyof typeof tokens.motion;
export type ZIndexToken = keyof typeof tokens.zIndex;
export type IconSizeToken = keyof typeof tokens.iconSize;

/** CSS-in-JS style helpers for inline styles needing token values */
export const tokenStyle = {
  /** Get a color token value for inline styles */
  color: (path: string) => `var(${path})` as const,
  /** Get a spacing token value for inline styles */
  space: (token: SpaceToken) => tokens.space[token],
  /** Get a radius token value for inline styles */
  radius: (token: RadiusToken) => tokens.radius[token],
  /** Get a shadow token value for inline styles */
  shadow: (token: ShadowToken) => tokens.shadow[token],
  /** Get a motion token value for inline styles */
  motion: (token: MotionToken) => tokens.motion[token],
};

/** CV paper tokens for white document on dark app background */
export const cvPaperTokens = {
  bg: 'var(--cv-paper-bg)',
  ink: 'var(--cv-paper-ink)',
  muted: 'var(--cv-paper-muted)',
  border: 'var(--cv-paper-border)',
};

/** Semantic color class names for Tailwind-style usage (maps to CSS variables) */
export const semanticClasses = {
  /** Backgrounds */
  bg: {
    app: 'bg-[var(--color-bg-app)]',
    surface: 'bg-[var(--color-bg-surface)]',
    elevated: 'bg-[var(--color-bg-elevated)]',
    popover: 'bg-[var(--color-bg-popover)]',
    subtle: 'bg-[var(--color-bg-subtle)]',
    accentTint: 'bg-[var(--color-bg-accent-tint)]',
  },
  /** Text colors */
  text: {
    primary: 'text-[var(--color-text-primary)]',
    secondary: 'text-[var(--color-text-secondary)]',
    muted: 'text-[var(--color-text-muted)]',
    inverse: 'text-[var(--color-text-inverse)]',
    onAccent: 'text-[var(--color-text-on-accent)]',
    accent: 'text-[var(--color-text-accent)]',
  },
  /** Borders */
  border: {
    subtle: 'border-[var(--color-border-subtle)]',
    default: 'border-[var(--color-border-default)]',
    strong: 'border-[var(--color-border-strong)]',
    focus: 'focus:ring-[var(--focus-ring)] focus:ring-2 focus:ring-offset-2',
  },
  /** Status colors */
  status: {
    success: {
      bg: 'bg-[var(--color-success)]/10',
      text: 'text-[var(--color-success)]',
      border: 'border-[var(--color-success)]',
    },
    warning: {
      bg: 'bg-[var(--color-warning)]/10',
      text: 'text-[var(--color-warning)]',
      border: 'border-[var(--color-warning)]',
    },
    error: {
      bg: 'bg-[var(--color-error)]/10',
      text: 'text-[var(--color-error)]',
      border: 'border-[var(--color-error)]',
    },
    accent: {
      bg: 'bg-[var(--color-accent)]/10',
      text: 'text-[var(--color-accent)]',
      border: 'border-[var(--color-accent)]',
    },
  },
  /** Typography */
  type: {
    display: 'text-[var(--text-display)] font-semibold leading-[1.2]',
    title1: 'text-[var(--text-title1)] font-semibold leading-[1.3]',
    title2: 'text-[var(--text-title2)] font-semibold leading-[1.35]',
    title3: 'text-[var(--text-title3)] font-semibold leading-[1.4]',
    body: 'text-[var(--text-body)] font-normal leading-[1.5]',
    bodyStrong: 'text-[var(--text-body)] font-medium leading-[1.5]',
    callout: 'text-[var(--text-callout)] font-normal leading-[1.5]',
    caption1: 'text-[var(--text-caption1)] font-normal leading-[1.4]',
    caption2: 'text-[var(--text-caption2)] font-normal leading-[1.4]',
  },
  /** Spacing */
  space: {
    p: {
      0: 'p-[var(--space-0)]',
      1: 'p-[var(--space-1)]',
      2: 'p-[var(--space-2)]',
      3: 'p-[var(--space-3)]',
      4: 'p-[var(--space-4)]',
      5: 'p-[var(--space-5)]',
      6: 'p-[var(--space-6)]',
      8: 'p-[var(--space-8)]',
      10: 'p-[var(--space-10)]',
    },
    px: {
      0: 'px-[var(--space-0)]',
      1: 'px-[var(--space-1)]',
      2: 'px-[var(--space-2)]',
      3: 'px-[var(--space-3)]',
      4: 'px-[var(--space-4)]',
      5: 'px-[var(--space-5)]',
      6: 'px-[var(--space-6)]',
    },
    py: {
      0: 'py-[var(--space-0)]',
      1: 'py-[var(--space-1)]',
      2: 'py-[var(--space-2)]',
      3: 'py-[var(--space-3)]',
      4: 'py-[var(--space-4)]',
      5: 'py-[var(--space-5)]',
      6: 'py-[var(--space-6)]',
    },
    gap: {
      1: 'gap-[var(--space-1)]',
      2: 'gap-[var(--space-2)]',
      3: 'gap-[var(--space-3)]',
      4: 'gap-[var(--space-4)]',
      5: 'gap-[var(--space-5)]',
      6: 'gap-[var(--space-6)]',
    },
    m: {
      0: 'm-[var(--space-0)]',
      1: 'm-[var(--space-1)]',
      2: 'm-[var(--space-2)]',
      3: 'm-[var(--space-3)]',
      4: 'm-[var(--space-4)]',
      5: 'm-[var(--space-5)]',
      6: 'm-[var(--space-6)]',
    },
  },
  /** Border radius */
  radius: {
    xs: 'rounded-[var(--radius-xs)]',
    sm: 'rounded-[var(--radius-sm)]',
    md: 'rounded-[var(--radius-md)]',
    lg: 'rounded-[var(--radius-lg)]',
    xl: 'rounded-[var(--radius-xl)]',
    '2xl': 'rounded-[var(--radius-2xl)]',
    full: 'rounded-[var(--radius-full)]',
  },
  /** Shadows */
  shadow: {
    sm: 'shadow-[var(--shadow-sm)]',
    md: 'shadow-[var(--shadow-md)]',
    lg: 'shadow-[var(--shadow-lg)]',
    xl: 'shadow-[var(--shadow-xl)]',
    card: 'shadow-[var(--shadow-card)]',
    popover: 'shadow-[var(--shadow-popover)]',
    dialog: 'shadow-[var(--shadow-dialog)]',
    overlay: 'shadow-[var(--shadow-overlay)]',
  },
  /** Transitions */
  transition: {
    fast: 'transition-[var(--transition-fast)]',
    normal: 'transition-[var(--transition-normal)]',
    slow: 'transition-[var(--transition-slow)]',
  },
  /** CV paper (white document on dark app) */
  cvPaper: {
    bg: 'bg-[var(--cv-paper-bg)]',
    ink: 'text-[var(--cv-paper-ink)]',
    muted: 'text-[var(--cv-paper-muted)]',
    border: 'border-[var(--cv-paper-border)]',
  },
} as const;

/** Flat type for all token paths */
export type Tokens = typeof tokens;

/** Get a token value by dot-notation path (e.g., "color.bg.surface") */
export function getToken(path: string): string {
  const keys = path.split(".");
  let current: unknown = tokens;
  for (const key of keys) {
    if (current && typeof current === "object" && key in current) {
      current = (current as Record<string, unknown>)[key];
    } else {
      return "";
    }
  }
  return typeof current === "string" ? current : "";
}