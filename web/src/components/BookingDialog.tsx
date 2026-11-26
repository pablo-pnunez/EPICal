import { Mail } from "lucide-react";
import { useEffect, useId, useRef, useState, type MouseEvent } from "react";
import { BOOKING_EMAIL, bookingDay, bookingMailto, bookingTemplate, bookingTitle, type BookingSlot } from "../lib/booking";
import { formatMinutes, madridMinutes } from "../lib/rooms";

const PLACEHOLDER = "Defensa TFG";

interface Props {
  room: string;
  /** Los huecos que se piden, en orden (al menos uno). */
  slots: BookingSlot[];
  /** Están libres según los horarios, pero no hay reservas de Nexus de esa semana. */
  unconfirmed: boolean;
  onClose: () => void;
}

/**
 * Copia al portapapeles. La web puede servirse por HTTP, donde `navigator.clipboard` no existe: entonces se
 * copia desde un campo temporal, que ha de estar dentro del diálogo (fuera todo está inactivo).
 */
async function copyText(text: string, host: HTMLElement): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    host.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

/** El correo que se va a abrir, con el motivo de la reserva por rellenar en su sitio. */
export function BookingDialog({ room, slots, unconfirmed, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const send = useRef<HTMLAnchorElement>(null);
  const titleId = useId();
  const errorId = useId();
  const [reason, setReason] = useState("");
  const [missing, setMissing] = useState(false);
  const [opened, setOpened] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!dialog.current!.open) dialog.current!.showModal();
    input.current!.focus();
  }, []);

  const clean = reason.trim().replace(/\s+/g, " ");
  const [before, after] = bookingTemplate(room, slots, madridMinutes(new Date()));
  const only = slots.length === 1 ? slots[0] : undefined;
  const message = `${before}${clean}${after}`;
  const invalid = missing && !clean;

  const open = (e: MouseEvent) => {
    if (clean) return setOpened(true);
    e.preventDefault();
    setMissing(true);
    input.current!.focus();
  };

  return (
    <dialog ref={dialog} className="booking" aria-labelledby={titleId} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send.current!.click();
        }}
      >
        <h2 id={titleId}>Solicitar reserva</h2>
        <p className="muted">
          {room} · {only ? `${bookingDay(only.date)} · ${formatMinutes(only.start)}–${formatMinutes(only.end)}` : `${slots.length} horarios`}
        </p>
        {unconfirmed && <p className="booking__warning">No hay datos de Nexus de esa semana: el aula podría estar ya reservada.</p>}

        <p className="muted booking__to">
          Correo para {BOOKING_EMAIL} con el asunto «{bookingTitle(room)}»
        </p>
        <div className="booking__preview">
          {before}
          <input
            ref={input}
            type="text"
            value={reason}
            maxLength={120}
            size={Math.max(reason.length, PLACEHOLDER.length) + 1}
            placeholder={PLACEHOLDER}
            aria-label="Motivo de la reserva"
            aria-invalid={invalid}
            aria-describedby={invalid ? errorId : undefined}
            onChange={(e) => {
              setReason(e.target.value);
              setOpened(false);
              setCopied(false);
            }}
          />
          {after}
        </div>
        {invalid && (
          <p id={errorId} className="booking__error" role="alert">
            Escribe para qué quieres reservar el aula.
          </p>
        )}
        {opened && (
          <p className="booking__done" role="status">
            Revisa el correo y envíalo: la reserva no está hecha hasta que lo confirmen. Si no se ha abierto nada,{" "}
            <button type="button" className="booking__copy" onClick={() => void copyText(message, dialog.current!).then(setCopied)}>
              copia el texto
            </button>{" "}
            y mándalo a {BOOKING_EMAIL}.{copied && <strong> Texto copiado.</strong>}
          </p>
        )}

        <div className="booking__actions">
          <button type="button" className="secondary" onClick={() => dialog.current!.close()}>
            {opened ? "Cerrar" : "Cancelar"}
          </button>
          <a ref={send} className="booking__send" href={bookingMailto(room, message)} onClick={open}>
            <Mail size={15} aria-hidden /> Abrir correo
          </a>
        </div>
      </form>
    </dialog>
  );
}
