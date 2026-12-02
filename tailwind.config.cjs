/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/renderer/**/*.{html,ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: {
          app: "var(--bg-app)",
          surface: "var(--bg-surface)",
          elevated: "var(--bg-elevated)",
          popover: "var(--bg-popover)",
          subtle: "var(--bg-subtle)",
          hover: "var(--bg-hover)",
          active: "var(--bg-active)",
        },
        line: {
          subtle: "var(--border-subtle)",
          DEFAULT: "var(--border-default)",
          strong: "var(--border-strong)",
        },
        ink: {
          primary: "var(--text-primary)",
          secondary: "var(--text-secondary)",
          muted: "var(--text-muted)",
        },
        accent: {
          DEFAULT: "var(--accent)",
          hover: "var(--accent-hover)",
          fg: "var(--accent-fg)",
          tint: "var(--accent-tint)",
          soft: "var(--accent-soft)",
          border: "var(--accent-border)",
          text: "var(--accent-text)",
        },
        state: {
          success: "var(--success)",
          "success-soft": "var(--success-soft)",
          "success-border": "var(--success-border)",
          warning: "var(--warning)",
          "warning-soft": "var(--warning-soft)",
          "warning-border": "var(--warning-border)",
          error: "var(--error)",
          "error-soft": "var(--error-soft)",
          "error-border": "var(--error-border)",
          info: "var(--info)",
          "info-soft": "var(--info-soft)",
          "info-border": "var(--info-border)",
        },
      },
      boxShadow: {
        popover: "var(--shadow-popover)",
        dialog: "var(--shadow-dialog)",
        toast: "var(--shadow-toast)",
        overlay: "var(--shadow-overlay)",
      },
      fontFamily: {
        sans: [
          "-apple-system",
          "BlinkMacSystemFont",
          '"SF Pro Text"',
          '"Segoe UI"',
          "Inter",
          "system-ui",
          "sans-serif",
        ],
        mono: [
          '"SF Mono"',
          "ui-monospace",
          '"JetBrains Mono"',
          '"Cascadia Code"',
          "Menlo",
          "monospace",
        ],
      },
    },
  },
  plugins: [],
};
