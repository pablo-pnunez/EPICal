/**
 * Solicitud de reserva de un aula o de cambio de aula: un correo ya redactado, que se abre en el programa de
 * correo de quien consulta (`mailto:`). Las reservas van a la administración del campus y los cambios de aula
 * a la Subdirección de Planificación Académica de la EPI. La web no envía nada ni reserva por sí misma.
 */

import { formatMinutes } from "./rooms";

export const BOOKING_EMAIL = "admoncgijon@uniovi.es";
export const ROOM_CHANGE_EMAIL = "planifica.epigijon@uniovi.es";

/** "reserva" = reserva nueva; "cambio" = trasladar al aula pedida algo que ya tiene otra. */
export type BookingKind = "reserva" | "cambio";

export interface BookingSlot {
  /** "aaaa-mm-dd" */
  date: string;
  /** Minutos desde medianoche, hora de Madrid. */
  start: number;
  end: number;
}

/** Los huecos del texto que rellena quien pide: el motivo de la reserva, o qué se cambia y desde qué aula. */
export type BookingField = "reason" | "activity" | "from";
export type BookingValues = Record<BookingField, string>;
export type BookingPart = string | { field: BookingField };

export const bookingEmail = (kind: BookingKind) => (kind === "cambio" ? ROOM_CHANGE_EMAIL : BOOKING_EMAIL);

const DAY_FMT = new Intl.DateTimeFormat("es-ES", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** "viernes 27 de noviembre de 2026" */
export function bookingDay(date: string): string {
  return DAY_FMT.format(new Date(`${date}T00:00:00Z`)).replace(",", "");
}

/** Saludo según la hora a la que se escribe el correo. */
export function greeting(minutes: number): string {
  if (minutes >= 6 * 60 && minutes < 14 * 60) return "Buenos días";
  if (minutes >= 14 * 60 && minutes < 21 * 60) return "Buenas tardes";
  return "Buenas noches";
}

/** "viernes 27 de noviembre de 2026 de 15:00 a 17:00" */
function bookingWhen(slot: BookingSlot): string {
  return `${bookingDay(slot.date)} de ${formatMinutes(slot.start)} a ${formatMinutes(slot.end)}`;
}

/** El texto del correo, partido por donde van los huecos que hay que rellenar. Con varios horarios, van en lista. */
export function bookingTemplate(kind: BookingKind, room: string, slots: BookingSlot[], nowMinutes: number): BookingPart[] {
  const hello = `${greeting(nowMinutes)},\n\n`;
  const when = slots.length === 1 ? ` el día ${bookingWhen(slots[0]!)}.` : ` en los siguientes horarios:\n\n${slots.map((s) => `- ${bookingWhen(s)}`).join("\n")}`;
  const bye = "\n\nGracias de antemano.\nUn saludo.";
  if (kind === "reserva") return [`${hello}Me gustaría reservar el aula ${room} para `, { field: "reason" }, `${when}${bye}`];
  return [`${hello}Me gustaría solicitar un cambio de aula para `, { field: "activity" }, ", del aula ", { field: "from" }, ` al aula ${room}${when}${bye}`];
}

export function bookingMessage(parts: BookingPart[], values: BookingValues): string {
  return parts.map((p) => (typeof p === "string" ? p : values[p.field])).join("");
}

/** Asunto del correo. Mientras falta el aula actual de un cambio, se ve con puntos suspensivos. */
export function bookingTitle(kind: BookingKind, room: string, from: string): string {
  return kind === "cambio" ? `Solicitud de cambio del aula ${from || "…"} al aula ${room}` : `Solicitud reserva del aula ${room}`;
}

export function bookingMailto(kind: BookingKind, subject: string, message: string): string {
  return `mailto:${bookingEmail(kind)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(message.replace(/\n/g, "\r\n"))}`;
}
