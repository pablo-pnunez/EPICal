import { Mail } from "lucide-react";
import { useEffect, useId, useRef, useState, type MouseEvent } from "react";
import { bookingDay, bookingEmail, bookingMailto, bookingMessage, bookingTemplate, bookingTitle, type BookingField, type BookingKind, type BookingSlot, type BookingValues } from "../lib/booking";
import { formatMinutes, madridMinutes } from "../lib/rooms";

const KINDS: Array<[BookingKind, string]> = [
  ["reserva", "No, es una reserva nueva"],
  ["cambio", "Sí, es un cambio de aula"],
];

const FIELDS: Record<BookingField, { label: string; placeholder: string; maxLength: number }> = {
  reason: { label: "Motivo de la reserva", placeholder: "Defensa TFG", maxLength: 120 },
  activity: { label: "Asignatura o actividad que cambia de aula", placeholder: "asignatura y grupo", maxLength: 120 },
  from: { label: "Aula actual", placeholder: "aula actual", maxLength: 60 },
};

const TEXT: Record<BookingKind, { missing: string; pending: string }> = {
  reserva: { missing: "Escribe para qué quieres reservar el aula.", pending: "la reserva no está hecha" },
  cambio: { missing: "Indica qué cambia de aula y en qué aula está ahora.", pending: "el cambio no está hecho" },
};

interface Props {
  room: string;
  /** Las demás aulas, como sugerencias para el aula actual de un cambio. */
  otherRooms: string[];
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

/**
 * Pregunta primero si es un cambio de aula (de ello dependen el destinatario y el texto) y enseña el correo que
 * se va a abrir, con los datos por rellenar en su sitio.
 */
export function BookingDialog({ room, otherRooms, slots, unconfirmed, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const inputs = useRef<Partial<Record<BookingField, HTMLInputElement | null>>>({});
  const send = useRef<HTMLAnchorElement>(null);
  const titleId = useId();
  const errorId = useId();
  const roomsId = useId();
  const kindName = useId();
  /** Sin respuesta preseleccionada: hay que contestar para ver el correo. */
  const [kind, setKind] = useState<BookingKind | null>(null);
  const [values, setValues] = useState<BookingValues>({ reason: "", activity: "", from: "" });
  const [missing, setMissing] = useState(false);
  const [opened, setOpened] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!dialog.current!.open) dialog.current!.showModal();
  }, []);

  const clean = (value: string) => value.trim().replace(/\s+/g, " ");
  const filled: BookingValues = { reason: clean(values.reason), activity: clean(values.activity), from: clean(values.from) };
  const parts = kind ? bookingTemplate(kind, room, slots, madridMinutes(new Date())) : [];
  const empty = parts.flatMap((p) => (typeof p !== "string" && !filled[p.field] ? [p.field] : []));
  const message = bookingMessage(parts, filled);
  const subject = kind ? bookingTitle(kind, room, filled.from) : "";
  const only = slots.length === 1 ? slots[0] : undefined;
  const invalid = missing && empty.length > 0;

  const touched = () => {
    setOpened(false);
    setCopied(false);
  };

  const open = (e: MouseEvent) => {
    if (empty.length === 0) return setOpened(true);
    e.preventDefault();
    setMissing(true);
    inputs.current[empty[0]!]?.focus();
  };

  return (
    <dialog ref={dialog} className="booking" aria-labelledby={titleId} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send.current?.click();
        }}
      >
        <h2 id={titleId}>{kind === "cambio" ? "Solicitar cambio de aula" : "Solicitar reserva"}</h2>
        <p className="muted">
          {room} · {only ? `${bookingDay(only.date)} · ${formatMinutes(only.start)}–${formatMinutes(only.end)}` : `${slots.length} horarios`}
        </p>
        {unconfirmed && <p className="booking__warning">No hay datos de Nexus de esa semana: el aula podría estar ya reservada.</p>}

        <fieldset className="booking__kind">
          <legend>¿Es un cambio de aula?</legend>
          {KINDS.map(([value, label]) => (
            <label key={value}>
              <input
                type="radio"
                name={kindName}
                checked={kind === value}
                onChange={() => {
                  setKind(value);
                  setMissing(false);
                  touched();
                }}
              />
              {label}
            </label>
          ))}
        </fieldset>

        {kind && (
          <>
            <p className="muted booking__to">
              Correo para {bookingEmail(kind)} con el asunto «{subject}»
            </p>
            <div className="booking__preview">
              {parts.map((part, i) => {
                if (typeof part === "string") return part;
                const { field } = part;
                const { label, placeholder, maxLength } = FIELDS[field];
                const wrong = missing && !filled[field];
                return (
                  <input
                    key={`${kind}-${i}`}
                    ref={(el) => {
                      inputs.current[field] = el;
                    }}
                    type="text"
                    value={values[field]}
                    maxLength={maxLength}
                    size={Math.max(values[field].length, placeholder.length) + 1}
                    placeholder={placeholder}
                    list={field === "from" ? roomsId : undefined}
                    aria-label={label}
                    aria-invalid={wrong}
                    aria-describedby={wrong ? errorId : undefined}
                    onChange={(e) => {
                      setValues({ ...values, [field]: e.target.value });
                      touched();
                    }}
                  />
                );
              })}
            </div>
            <datalist id={roomsId}>
              {otherRooms.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </>
        )}
        {kind && invalid && (
          <p id={errorId} className="booking__error" role="alert">
            {TEXT[kind].missing}
          </p>
        )}
        {kind && opened && (
          <p className="booking__done" role="status">
            Revisa el correo y envíalo: {TEXT[kind].pending} hasta que lo confirmen. Si no se ha abierto nada,{" "}
            <button type="button" className="booking__copy" onClick={() => void copyText(message, dialog.current!).then(setCopied)}>
              copia el texto
            </button>{" "}
            y mándalo a {bookingEmail(kind)}.{copied && <strong> Texto copiado.</strong>}
          </p>
        )}

        <div className="booking__actions">
          <button type="button" className="secondary" onClick={() => dialog.current!.close()}>
            {opened ? "Cerrar" : "Cancelar"}
          </button>
          {kind && (
            <a ref={send} className="booking__send" href={bookingMailto(kind, subject, message)} onClick={open}>
              <Mail size={15} aria-hidden /> Abrir correo
            </a>
          )}
        </div>
        {/* Con más de un campo, Intro solo envía el formulario si hay un botón de envío. */}
        <button type="submit" hidden />
      </form>
    </dialog>
  );
}
