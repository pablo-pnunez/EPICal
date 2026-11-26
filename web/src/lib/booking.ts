/**
 * Solicitud de reserva de un aula: un correo ya redactado a la administración del campus, que se abre en el
 * programa de correo de quien consulta (`mailto:`). La web no envía nada ni reserva por sí misma.
 */

import { formatMinutes } from "./rooms";

export const BOOKING_EMAIL = "admoncgijon@uniovi.es";

export interface BookingSlot {
  /** "aaaa-mm-dd" */
  date: string;
  /** Minutos desde medianoche, hora de Madrid. */
  start: number;
  end: number;
}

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

/** El texto del correo partido por donde va el motivo: [antes, después]. Con varios huecos, van en lista. */
export function bookingTemplate(room: string, slots: BookingSlot[], nowMinutes: number): [string, string] {
  const when = slots.length === 1 ? ` el día ${bookingWhen(slots[0]!)}.` : ` en los siguientes horarios:\n\n${slots.map((s) => `- ${bookingWhen(s)}`).join("\n")}`;
  return [`${greeting(nowMinutes)},\n\nMe gustaría reservar el aula ${room} para `, `${when}\n\nGracias de antemano.\nUn saludo.`];
}

/** Asunto del correo (el motivo que escribe quien pide la reserva va en el texto). */
export function bookingTitle(room: string): string {
  return `Solicitud reserva del aula ${room}`;
}

export function bookingMailto(room: string, message: string): string {
  return `mailto:${BOOKING_EMAIL}?subject=${encodeURIComponent(bookingTitle(room))}&body=${encodeURIComponent(message.replace(/\n/g, "\r\n"))}`;
}
