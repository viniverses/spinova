import {
  differenceInMinutes,
  format,
  isToday,
  isValid,
  isYesterday,
  parseISO,
} from "date-fns";
import { ptBR } from "date-fns/locale/pt-BR";

const toValidDate = (value: string | Date): Date | null => {
  const date = typeof value === "string" ? parseISO(value) : value;
  if (isValid(date)) return date;
  if (typeof value === "string") {
    const fallback = new Date(value);
    if (isValid(fallback)) return fallback;
  }
  return null;
};

/**
 * Formats a monetary value to Brazilian Real (BRL) with space.
 * Example: formatCurrency("80.00") -> "R$ 80,00"
 */
export const formatCurrency = (value: string | number): string => {
  const num = typeof value === "number" ? value : Number(value);
  if (isNaN(num)) return "R$ 0,00";
  return `R$ ${num.toFixed(2).replace(".", ",")}`;
};

/**
 * Formats a postal code (CEP) into XXXXX-XXX format.
 * Example: formatCep("01310100") -> "01310-100"
 */
export const formatCep = (value: string): string => {
  const digits = value.replace(/\D/g, "").slice(0, 8);
  if (digits.length > 5) {
    return `${digits.slice(0, 5)}-${digits.slice(5)}`;
  }
  return digits;
};

/**
 * Formats an ISO date string or Date object into localized pt-BR string.
 * Example: formatDate("2026-09-06T08:00:00Z") -> "06 de set de 2026"
 */
export const formatDate = (
  value: string | Date,
  pattern = "dd 'de' MMM 'de' yyyy",
): string => {
  const date = toValidDate(value);
  if (!date) return String(value);
  return format(date, pattern, { locale: ptBR });
};

/**
 * Formats a time string in 24h HH:mm format.
 */
export const formatTime = (value: string | Date): string => {
  const date = toValidDate(value);
  if (!date) return "";
  return format(date, "HH:mm", { locale: ptBR });
};

/**
 * Formats a chat thread timestamp relative to now in pt-BR.
 */
export const formatRelativeThreadDate = (value: string | Date): string => {
  const date = toValidDate(value);
  if (!date) return "";

  const diffMin = differenceInMinutes(new Date(), date);
  if (diffMin < 1) return "Agora";
  if (diffMin < 60) return `Há ${diffMin} min`;
  if (isToday(date)) return format(date, "'Hoje,' HH:mm", { locale: ptBR });
  if (isYesterday(date)) {
    return format(date, "'Ontem,' HH:mm", { locale: ptBR });
  }
  return format(date, "d MMM", { locale: ptBR });
};

/**
 * Translates product physical format to Brazilian Portuguese user-friendly label.
 */
export const formatProductFormat = (productFormat: string): string => {
  switch (productFormat) {
    case "vinyl":
      return "Vinil";
    case "cd":
      return "CD";
    case "cassette":
      return "Fita K7";
    default:
      return productFormat;
  }
};

/**
 * Formats an order ID into a short uppercase display code.
 * Example: formatOrderCode("a1b2c3d4-...") -> "#A1B2C3D4"
 */
export const formatOrderCode = (orderId: string): string => {
  return `#${orderId.slice(0, 8).toUpperCase()}`;
};
