import { Maximize, Minus, Plus } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { roomHref } from "../lib/rooms";
import type { GisFloorPlan, GisSpace } from "../types";

export type PlanState = "free" | "partial" | "busy" | "closed";

export interface PlanRoom {
  /** Sin estado, el aula se dibuja neutra (fuera de los filtros o sin datos). */
  state?: PlanState;
  /** Contorno discontinuo: el estado no está confirmado por Nexus. */
  unconfirmed?: boolean;
  /** Texto emergente. */
  title: string;
}

interface Props {
  plan: GisFloorPlan;
  rooms: Map<string, PlanRoom>;
  /** Clave del aula que se señala; el plano se abre centrado en ella. */
  highlight?: string;
  /** Lunes con el que abrir la ficha al pulsar un aula. */
  monday?: string;
  label: string;
}

const MAX_ZOOM = 8;
/** Tamaño de letra de los rótulos, en píxeles de pantalla. */
const FONT_PX = 12;
const MIN_FONT_PX = 8;

/** Parte en dos líneas equilibradas los rótulos largos con espacios ("Sala de Juntas"). */
function lines(label: string): string[] {
  const words = label.split(" ");
  if (label.length <= 8 || words.length < 2) return [label];
  let best = [label];
  for (let i = 1; i < words.length; i++) {
    const pair = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
    if (Math.max(...pair.map((l) => l.length)) < Math.max(...best.map((l) => l.length))) best = pair;
  }
  return best;
}

/** `scale` = píxeles por unidad del plano. El rótulo mantiene su tamaño en pantalla y se omite si no cabe. */
function Label({ space, scale, forced }: { space: GisSpace; scale: number; forced: boolean }) {
  if (!space.label || !space.at || !scale) return null;
  const text = lines(space.label);
  const longest = Math.max(...text.map((l) => l.length));
  // Ancho aproximado de un carácter: 0,6 veces el cuerpo. El hueco útil, el diámetro del círculo inscrito.
  const fit = ((space.radius ?? 0) * 2.05 * scale) / (longest * 0.6);
  let px = Math.min(FONT_PX, fit);
  if (px < MIN_FONT_PX) {
    if (!forced) return null;
    px = MIN_FONT_PX + 2;
  }
  const size = px / scale;
  const [x, y] = space.at;
  return (
    <text className="plan__label" x={x} y={y - ((text.length - 1) * size * 1.1) / 2} fontSize={size}>
      {text.map((l, i) => (
        <tspan key={i} x={x} dy={i === 0 ? 0 : size * 1.1}>
          {l}
        </tspan>
      ))}
    </text>
  );
}

/**
 * Plano de una planta en SVG. El zoom ensancha el dibujo dentro de una caja con desplazamiento propio, así
 * que se recorre con el dedo o la rueda como cualquier otra zona de la página.
 */
export function FloorPlan({ plan, rooms, highlight, monday, label }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [zoom, setZoom] = useState<number | null>(null);
  /** Punto del plano (fracción 0-1) que debe quedar en el centro tras cambiar el zoom. */
  const center = useRef<[number, number] | null>(null);

  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setSize({ width: el.clientWidth, height: Math.max(280, Math.round(window.innerHeight * 0.7)) });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const target = highlight ? plan.spaces.find((s) => s.room === highlight) : undefined;
  /** Ancho en píxeles con zoom 1: la planta entera a la vista (descontando el borde de la caja). */
  const fitWidth = size ? Math.min(size.width, ((size.height - 2) * plan.width) / plan.height) : 0;
  // En pantallas estrechas se abre ampliado hacia el aula señalada.
  const initialZoom = target && size && size.width < 600 && fitWidth ? Math.min(3, Math.max(1, 700 / fitWidth)) : 1;
  const level = zoom ?? initialZoom;
  const width = fitWidth * level;

  // Otra planta u otra aula: se vuelve al encuadre inicial.
  useEffect(() => {
    setZoom(null);
    center.current = target?.at ? [target.at[0] / plan.width, target.at[1] / plan.height] : [0.5, 0.5];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, highlight]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !width || !center.current) return;
    const [fx, fy] = center.current;
    el.scrollLeft = fx * width - el.clientWidth / 2;
    el.scrollTop = fy * ((width * plan.height) / plan.width) - el.clientHeight / 2;
    center.current = null;
  });

  const zoomTo = useCallback((next: number) => {
    const el = box.current;
    if (el && el.scrollWidth && el.scrollHeight) center.current = [(el.scrollLeft + el.clientWidth / 2) / el.scrollWidth, (el.scrollTop + el.clientHeight / 2) / el.scrollHeight];
    setZoom(Math.min(MAX_ZOOM, Math.max(1, next)));
  }, []);

  const scale = width / plan.width;

  return (
    <div className="plan">
      <div className="plan__zoom" role="group" aria-label="Zoom del plano">
        <button type="button" className="secondary icon-button" onClick={() => zoomTo(level * 1.5)} disabled={level >= MAX_ZOOM} aria-label="Acercar">
          <Plus size={16} aria-hidden />
        </button>
        <button type="button" className="secondary icon-button" onClick={() => zoomTo(level / 1.5)} disabled={level <= 1} aria-label="Alejar">
          <Minus size={16} aria-hidden />
        </button>
        <button type="button" className="secondary icon-button" onClick={() => zoomTo(1)} disabled={level <= 1} aria-label="Ver la planta entera">
          <Maximize size={16} aria-hidden />
        </button>
      </div>
      <div className="plan__scroll" ref={box} tabIndex={0}>
        <svg className="plan__svg" viewBox={`0 0 ${plan.width} ${plan.height}`} style={{ width, height: (width * plan.height) / plan.width }} role="group" aria-label={label}>
          {plan.spaces.map((s, i) => {
            const room = s.room ? rooms.get(s.room) : undefined;
            const classes = ["plan__space", `plan__space--${s.kind}`, room?.state ? `plan__space--${room.state}` : "", room?.unconfirmed ? "plan__space--unconfirmed" : "", s.room && s.room === highlight ? "plan__space--current" : ""].filter(Boolean).join(" ");
            const shape = <path className={classes} d={s.path} fillRule="evenodd" />;
            if (!s.room || !room) return <g key={i}>{shape}</g>;
            return (
              <Link key={i} to={roomHref(s.room, monday)} className="plan__room" aria-label={room.title}>
                <title>{room.title}</title>
                {shape}
              </Link>
            );
          })}
          <path className="plan__walls" d={plan.walls} />
          {target && <path className="plan__outline" d={target.path} />}
          {plan.spaces.map((s, i) => (
            <Label key={i} space={s} scale={scale} forced={!!highlight && s.room === highlight} />
          ))}
        </svg>
      </div>
    </div>
  );
}

/** Pie de los planos: de dónde salen. */
export function PlanCredit({ baseUrl }: { baseUrl: string }) {
  return (
    <p className="muted plan__credit">
      Planos del{" "}
      <a href={`${baseUrl}/GISUniovi/`} target="_blank" rel="noreferrer">
        GIS de la Universidad de Oviedo
      </a>
      .
    </p>
  );
}
