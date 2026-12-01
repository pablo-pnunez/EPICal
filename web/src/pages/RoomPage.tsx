import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { BookingDialog } from "../components/BookingDialog";
import { RoomLocation } from "../components/RoomLocation";
import { RoomWeekTable } from "../components/RoomWeekTable";
import { ErrorBox, Loading } from "../components/Status";
import { DayTabs, useNarrow, useNow, useVisibleDay, weekRange } from "../components/WeekGrid";
import { getAcademicCalendar, getRoomPdfOccupancy, getRoomWeek, getRooms, useAsync } from "../lib/api";
import type { BookingSlot } from "../lib/booking";
import { roomPlace } from "../lib/gis";
import { addDays, findRoom, isDateKey, mondayOf, roomSummary, roomWeekOccupancy, sourceNote } from "../lib/rooms";
import type { RoomType } from "../types";

const TYPE_LABEL: Record<RoomType, string> = { teoria: "Aula de teoría", laboratorio: "Aula de ordenadores", otro: "Otro espacio" };
const FETCHED_FMT = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" });

/** /aulas/:aula — ficha de un aula y su ocupación semana a semana. */
export function RoomPage() {
  const { aula = "" } = useParams();
  const [sp, setSp] = useSearchParams();
  const catalog = useAsync(getRooms, []);
  const pdf = useAsync(getRoomPdfOccupancy, []);
  const calendar = useAsync(getAcademicCalendar, []);

  // Reloj para atenuar lo pasado y mover la línea de la hora actual.
  const now = useNow();
  const today = now.date;
  const monday = mondayOf(isDateKey(sp.get("semana")) ? sp.get("semana")! : today);
  const thisMonday = mondayOf(today);
  const goTo = (m: string) => setSp(m === thisMonday ? {} : { semana: m }, { replace: true });

  const room = findRoom(catalog.data, aula);
  const hasWeek = !!catalog.data?.weeks[monday];
  const week = useAsync(() => (hasWeek ? getRoomWeek(monday) : Promise.resolve(null)), [monday, hasWeek]);

  useEffect(() => {
    const prev = document.title;
    if (room) document.title = `${room.name} · Aulas · EPIcal`;
    return () => {
      document.title = prev;
    };
  }, [room]);

  const occ = useMemo(() => (room && !week.loading ? roomWeekOccupancy(room, monday, week.data, pdf.data, calendar.data) : null), [room, week.loading, week.data, pdf.data, calendar.data, monday]);
  // De lunes a viernes; el sábado solo aparece las semanas en que el aula tiene algo reservado.
  const days = useMemo(() => (occ?.slots.some((s) => s.day === 5 && s.status === "ocupado") ? [0, 1, 2, 3, 4, 5] : [0, 1, 2, 3, 4]), [occ]);

  const narrow = useNarrow();
  const [day, setDay] = useVisibleDay(monday, days, now);
  /** Huecos cuya reserva se está pidiendo (diálogo abierto). */
  const [booking, setBooking] = useState<BookingSlot[] | null>(null);

  if (catalog.loading) return <Loading label="Cargando aula…" />;
  if (!room) {
    return (
      <ErrorBox>
        No se conoce ningún aula «{aula}». <Link to="/aulas">Ver todas las aulas</Link>
      </ErrorBox>
    );
  }

  const summary = roomSummary(room);
  const range = weekRange(monday, days.length, narrow);
  return (
    <div>
      <nav className="crumbs" aria-label="Ruta">
        <Link to="/">Inicio</Link>
        {" / "}
        <Link to="/aulas">Aulas</Link>
      </nav>
      <header className="room-head">
        <h1>{room.name}</h1>
        <p className="muted">
          {[room.building?.name, roomPlace(room), TYPE_LABEL[room.type], summary].filter(Boolean).join(" · ")}
          {!room.nexus && <> · No se gestiona en Nexus: solo se conocen sus clases.</>}
          {room.gis && (
            <>
              {" · "}
              <a href="#plano">Ver en el plano</a>
            </>
          )}
        </p>
      </header>

      <div className="panel room-week-panel">
        <div className="room-week__bar">
          <button type="button" className="secondary room-week__arrow room-week__arrow--prev" onClick={() => goTo(addDays(monday, -7))} aria-label="Semana anterior">
            <ChevronLeft size={16} aria-hidden />
          </button>
          <button type="button" className="secondary room-week__arrow room-week__arrow--next" onClick={() => goTo(addDays(monday, 7))} aria-label="Semana siguiente">
            <ChevronRight size={16} aria-hidden />
          </button>
          <h2 className="room-week__range">{range}</h2>
          {/* Solo se reservan las aulas que gestiona el centro (las de Nexus), y de hoy en adelante. */}
          {room.nexus && addDays(monday, 5) >= today && <span className="muted room-week__hint">{narrow ? "Toca un hueco libre para reservar" : "Arrastra sobre un hueco libre para reservar (Ctrl: varios)"}</span>}
          <span className="muted room-week__source" title={occ ? sourceNote(occ) : undefined}>
            {occ?.source === "nexus" && occ.fetchedAt ? `Nexus, ${FETCHED_FMT.format(new Date(occ.fetchedAt))}` : ""}
          </span>
          <button type="button" className="secondary room-week__today-button" disabled={monday === thisMonday} onClick={() => goTo(thisMonday)}>
            Hoy
          </button>
          <input type="date" className="room-week__date" aria-label="Ir a una fecha" value={monday} onChange={(e) => isDateKey(e.target.value) && goTo(mondayOf(e.target.value))} />
        </div>

        {!occ ? (
          <Loading label="Consultando ocupación…" />
        ) : (
          <>
            {/* Sin Nexus hay que avisar siempre y a la vista: un aula «libre» puede estar reservada. */}
            {occ.source === "pdf" && <p className="muted room-week__warning">{sourceNote(occ)}</p>}
            {narrow && <DayTabs monday={monday} days={days} day={day} onDay={setDay} />}
            <RoomWeekTable occ={occ} monday={monday} days={narrow ? [day] : days} now={now} onRequest={room.nexus ? setBooking : undefined} />
          </>
        )}
      </div>

      {booking && (
        <BookingDialog
          room={room.name}
          otherRooms={catalog.data!.rooms.filter((r) => r.name !== room.name).map((r) => r.name)}
          slots={booking}
          unconfirmed={occ?.source !== "nexus"}
          onClose={() => setBooking(null)}
        />
      )}

      <RoomLocation room={room} catalog={catalog.data!} />
    </div>
  );
}
