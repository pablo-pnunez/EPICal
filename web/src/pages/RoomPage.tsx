import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { RoomLocation } from "../components/RoomLocation";
import { RoomWeekTable } from "../components/RoomWeekTable";
import { ErrorBox, Loading } from "../components/Status";
import { getAcademicCalendar, getRoomPdfOccupancy, getRoomWeek, getRooms, useAsync } from "../lib/api";
import { roomPlace } from "../lib/gis";
import { ROOM_DAY_LABELS, addDays, findRoom, isDateKey, madridMinutes, mondayOf, roomSummary, roomWeekOccupancy, sourceNote, todayKey, weekdayOf } from "../lib/rooms";
import type { RoomType } from "../types";

const TYPE_LABEL: Record<RoomType, string> = { teoria: "Aula de teoría", laboratorio: "Aula de ordenadores", otro: "Otro espacio" };
const RANGE_FMT = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const SHORT_RANGE_FMT = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const FETCHED_FMT = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" });
/** Por debajo de este ancho se ve un día cada vez (el mismo corte que en own.css). */
const NARROW = "(max-width: 640px)";

const utc = (key: string) => new Date(`${key}T00:00:00Z`);

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches);
  useEffect(() => {
    const query = window.matchMedia(NARROW);
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return narrow;
}

/** /aulas/:aula — ficha de un aula y su ocupación semana a semana. */
export function RoomPage() {
  const { aula = "" } = useParams();
  const [sp, setSp] = useSearchParams();
  const catalog = useAsync(getRooms, []);
  const pdf = useAsync(getRoomPdfOccupancy, []);
  const calendar = useAsync(getAcademicCalendar, []);

  // Reloj para atenuar lo pasado y mover la línea de la hora actual.
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setClock(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  const today = todayKey(clock);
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
  const [picked, setPicked] = useState<{ monday: string; day: number } | null>(null);
  // Día visible en móvil: el elegido; si no, hoy (en su semana) o el primero.
  const wanted = picked?.monday === monday ? picked.day : monday === thisMonday ? weekdayOf(today) : 0;
  const day = days.includes(wanted) ? wanted : days[0]!;

  if (catalog.loading) return <Loading label="Cargando aula…" />;
  if (!room) {
    return (
      <ErrorBox>
        No se conoce ningún aula «{aula}». <Link to="/aulas">Ver todas las aulas</Link>
      </ErrorBox>
    );
  }

  const summary = roomSummary(room);
  const lastDay = utc(addDays(monday, days.length - 1));
  const range = (narrow ? SHORT_RANGE_FMT : RANGE_FMT).formatRange(utc(monday), lastDay);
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
            {narrow && (
              <div className="room-week__tabs" role="group" aria-label="Día">
                {days.map((d) => (
                  <button key={d} type="button" aria-pressed={d === day} aria-label={`${ROOM_DAY_LABELS[d]} ${Number(addDays(monday, d).slice(8))}`} onClick={() => setPicked({ monday, day: d })}>
                    {ROOM_DAY_LABELS[d]!.slice(0, 3)} {Number(addDays(monday, d).slice(8))}
                  </button>
                ))}
              </div>
            )}
            <RoomWeekTable occ={occ} monday={monday} days={narrow ? [day] : days} now={{ date: today, minutes: madridMinutes(clock) }} />
          </>
        )}
      </div>

      <RoomLocation room={room} catalog={catalog.data!} />
    </div>
  );
}
