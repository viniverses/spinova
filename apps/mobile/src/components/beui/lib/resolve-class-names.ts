import { colors, withAlpha } from "@/lib/theme";

const TOKEN_HEX: Record<string, string> = {
  background: colors.background,
  foreground: colors.foreground,
  surface: colors.surface.DEFAULT,
  "surface-base": colors.surface.base,
  "surface-elevated": colors.surface.elevated,
  "surface-control": colors.surface.control,
  muted: colors.muted.DEFAULT,
  "muted-foreground": colors.muted.foreground,
  primary: colors.primary.DEFAULT,
  "on-primary": colors["on-primary"],
  destructive: colors.destructive,
  success: colors.success,
  warning: colors.warning,
  border: "#FFFFFF",
  "border-strong": "#FFFFFF",
  black: "#000000",
  white: "#FFFFFF",
};

const DEFAULT_ALPHA: Record<string, number> = {
  border: 0.1,
  "border-strong": 0.18,
};

function resolveColorToken(raw: string): string | undefined {
  const [token, opacityPart] = raw.split("/");
  if (!token) return undefined;
  const hex = TOKEN_HEX[token];
  if (!hex) return undefined;

  if (opacityPart !== undefined) {
    const pct = Number.parseFloat(opacityPart);
    if (!Number.isNaN(pct)) {
      return withAlpha(hex, Math.max(0, Math.min(1, pct / 100)));
    }
  }

  const defaultAlpha = DEFAULT_ALPHA[token];
  if (defaultAlpha !== undefined) {
    return withAlpha(hex, defaultAlpha);
  }

  return hex;
}

export type ResolvedStyle = {
  color?: string;
  backgroundColor?: string;
  borderColor?: string;
};

/**
 * NativeWind-compatible drop-in for beUI Native's `useResolveClassNames`,
 * mapping beUI semantic color classes directly to Spinova's dark theme palette.
 */
export function useResolveClassNames(className?: string): ResolvedStyle {
  if (!className) return {};

  const result: ResolvedStyle = {};
  const tokens = className.trim().split(/\s+/);

  for (const token of tokens) {
    if (token.startsWith("text-")) {
      const resolved = resolveColorToken(token.slice(5));
      if (resolved) result.color = resolved;
    } else if (token.startsWith("bg-")) {
      const resolved = resolveColorToken(token.slice(3));
      if (resolved) result.backgroundColor = resolved;
    } else if (token.startsWith("border-")) {
      const resolved = resolveColorToken(token.slice(7));
      if (resolved) result.borderColor = resolved;
    }
  }

  return result;
}
