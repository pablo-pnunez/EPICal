import { Link } from "react-router-dom";
import { getRooms, useAsync } from "../lib/api";
import { roomPlace } from "../lib/gis";
import { findRoom, mondayOf, roomHref, roomSummary } from "../lib/rooms";

/**
 * Nombre de un aula tal como sale en un horario, enlazado a su ficha de ocupación. `date` ("aaaa-mm-dd")
 * abre la ficha en la semana de esa clase. Si el aula no está en el catálogo (texto raro en el PDF, o el
 * servidor aún no ha generado las aulas) se deja como texto.
 */
export function RoomLink({ name, date }: { name: string; date?: string }) {
  const catalog = useAsync(getRooms, []);
  const room = findRoom(catalog.data, name);
  if (!room) return <>{name}</>;
  const details = [roomPlace(room), roomSummary(room)].filter(Boolean).join(" · ");
  return (
    <Link to={roomHref(room.key, date ? mondayOf(date) : undefined)} className="room-link" title={`${room.name}${details ? ` · ${details}` : ""} · ver ocupación`}>
      {name}
    </Link>
  );
}
