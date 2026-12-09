"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Clock3, Droplets, Fuel, MapPin, Minus, Plus, RotateCcw, Route, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PORT_CALL } from "@/lib/port-call";
import type { Message, Translate } from "@/lib/translations";
import { analyzeVoyage, usd, VOYAGE } from "@/lib/voyage-model";

type Point = [number, number];
type Land = Point[][][];
type Analysis = ReturnType<typeof analyzeVoyage>;

const ROUTE: Point[] = [[120.25, 22.60], [120.22, 23.85], [120.95, 25.45], [123.0, 28.1], [125.6, 31.3], [127.4, 33.8], [129.04, 35.10]];

function RouteMap({ t }: { t: Translate }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [land, setLand] = useState<Land>([]);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    const request = new AbortController();
    fetch("/data/east-asia-land.json", { signal: request.signal })
      .then((response) => response.ok ? response.json() : [])
      .then(setLand).catch(() => {});
    return () => request.abort();
  }, []);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const draw = () => {
      const { width, height } = element.getBoundingClientRect();
      const scale = window.devicePixelRatio || 1;
      element.width = Math.round(width * scale);
      element.height = Math.round(height * scale);
      const ctx = element.getContext("2d");
      if (!ctx) return;
      ctx.scale(scale, scale);
      ctx.fillStyle = "#0a222f";
      ctx.fillRect(0, 0, width, height);
      const p = Math.min(width / 36, height / 22) * zoom;
      const project = ([lon, lat]: Point): Point => [(lon - 125) * p * 0.91 + width / 2, (29.2 - lat) * p + height / 2];
      const path = (points: Point[]) => points.forEach((point, index) => {
        const [x, y] = project(point);
        if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });

      ctx.strokeStyle = "#123341";
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let lon = 90; lon < 165; lon += 4) path([[lon, 0], [lon, 60]]);
      for (let lat = 0; lat < 60; lat += 4) path([[90, lat], [165, lat]]);
      ctx.stroke();

      ctx.fillStyle = "#163642";
      ctx.strokeStyle = "#2d5260";
      ctx.lineWidth = 1.05;
      for (const polygon of land) {
        ctx.beginPath();
        for (const ring of polygon) { path(ring); ctx.closePath(); }
        ctx.fill("evenodd");
        ctx.stroke();
      }

      ctx.font = '10px "IBM Plex Mono", monospace';
      ctx.fillStyle = "#83a8b8";
      ctx.textAlign = "center";
      for (const [label, point] of [["CHINA", [114.5, 31.4]], ["JAPAN", [135.5, 35.1]], ["EAST CHINA SEA", [127.5, 26.4]]] satisfies [Message, Point][]) {
        ctx.fillText(t(label), ...project(point));
      }

      ctx.beginPath();
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#275c69";
      ctx.lineWidth = 7;
      path(ROUTE);
      ctx.stroke();
      ctx.beginPath();
      ctx.strokeStyle = "#63e6dc";
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 4]);
      path(ROUTE);
      ctx.stroke();
      ctx.setLineDash([]);
      for (const [port, point, dx] of [["KAOHSIUNG", ROUTE[0], -21], ["BUSAN", ROUTE.at(-1)!, 11]] satisfies [Message, Point, number][]) {
        const [x, y] = project(point);
        ctx.beginPath();
        ctx.arc(x, y, 8, 0, Math.PI * 2);
        ctx.fillStyle = "#22545e";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.fillStyle = "#82f4e7";
        ctx.fill();
        ctx.font = '11px "IBM Plex Mono", monospace';
        ctx.fillStyle = "#e8f7f8";
        ctx.textAlign = dx < 0 ? "right" : "left";
        ctx.fillText(t(port), x + dx, y - 8);
      }
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    return () => observer.disconnect();
  }, [land, t, zoom]);

  return <div className="map-frame">
    <canvas ref={canvas} role="img" aria-label={t("Illustrative route from Kaohsiung to Busan through the East China Sea")} />
    <div className="map-scale"><span className="map-line" /> {t("Illustrative route")}</div>
    <div className="zoom-controls" aria-label={t("Map zoom")}>
      <Button size="icon" variant="outline" aria-label={t("Zoom in")} onClick={() => setZoom(Math.min(zoom + .2, 1.8))} disabled={zoom >= 1.8}><Plus size={15} /></Button>
      <Button size="icon" variant="outline" aria-label={t("Zoom out")} onClick={() => setZoom(Math.max(zoom - .2, .8))} disabled={zoom <= .8}><Minus size={15} /></Button>
      <Button size="icon" variant="outline" aria-label={t("Reset zoom")} onClick={() => setZoom(1)}><RotateCcw size={13} /></Button>
    </div>
    <small className="map-credit">{t("Made with Natural Earth")}</small>
  </div>;
}

export function PortCallRecord({ t }: { t: Translate }) {
  const events = [
    { label: "Departed Kaohsiung", timestamp: PORT_CALL.departedOriginAt },
    { label: "Arrived at Busan", timestamp: PORT_CALL.arrivedDestinationAt },
    { label: "Departed Busan", timestamp: PORT_CALL.departedDestinationAt },
  ] as const;

  return <section className="panel port-call" aria-labelledby="port-call-title">
    <div className="panel-head">
      <div>
        <h2 id="port-call-title">{t("Actual port call record")}</h2>
        <p>{t("Bulk carrier · Vessel key {key}", { key: PORT_CALL.vesselKey })}</p>
        <p>{t("Reported port times · Time zone unspecified in source")}</p>
      </div>
      <a className="port-call-source" href={PORT_CALL.sourceUrl} target="_blank" rel="noreferrer">
        {t("Busan Port Authority data")} <ArrowUpRight size={14} />
      </a>
    </div>
    <dl className="port-call-events">
      {events.map(({ label, timestamp }) => <div key={label}>
        <dt>{t(label)}</dt>
        <dd><time dateTime={timestamp}>{timestamp.replace("T", " ")}</time></dd>
      </div>)}
    </dl>
  </section>;
}

export function VoyageMetrics({ analysis, t }: { analysis: Analysis; t: Translate }) {
  const metrics = [
    { label: "Estimated fuel savings", main: usd(analysis.grossSavings),
      detail: t("Baseline {baseline} → JIT {jit}", { baseline: usd(analysis.baselineFuelCost), jit: usd(analysis.jitFuelCost) }), icon: Fuel, accent: true },
    { label: "Estimated demurrage reduction", main: usd(analysis.demurrageTransfer),
      detail: t("Baseline {baseline} → JIT {jit}", { baseline: usd(analysis.baselineDemurrage), jit: usd(analysis.remainingDemurrage) }), icon: Timer },
    { label: "Modeled JIT speed", main: t("{speed} kn", { speed: analysis.speed.toFixed(1) }), detail: t("Baseline {speed} kn", { speed: VOYAGE.baselineSpeed.toFixed(1) }), icon: Route },
    { label: "Estimated shared net benefit", main: usd(analysis.sharedGain), detail: t("Before performance fee"), icon: Droplets },
  ] satisfies { label: Message; main: string; detail: string; icon: typeof Fuel; accent?: boolean }[];
  return <div className="metrics" aria-live="polite">
    {metrics.map(({ label, main, detail, icon: Icon, accent }) => <div className={`metric ${accent ? "metric-accent" : ""}`} key={label}>
      <div className="metric-top"><span>{t(label)}</span><Icon size={17} /></div>
      <strong>{main}</strong><span className="metric-detail">{accent && <ArrowDownRight size={14} />}{detail}</span>
    </div>)}
  </div>;
}

export function VoyageVisuals({ analysis, onWait, t }: { analysis: Analysis; onWait: (wait: number) => void; t: Translate }) {
  const { targetHours, baselineHours, jitHours, waitHours } = analysis;
  const rows = [
    { title: t("Sail fast, then wait"), transit: baselineHours, wait: waitHours, fuel: VOYAGE.baselineFuel, type: "baseline" },
    { title: t("Just-in-time arrival"), transit: jitHours, wait: analysis.remainingWait, fuel: analysis.jitFuel, type: "jit" },
  ];
  return <div className="visual-grid">
    <section className="panel analysis-card" aria-labelledby="arrival-title">
      <div className="panel-head"><div><h2 id="arrival-title">{t("Arrival comparison")}</h2><p>{t("Same berth window, different sailing speeds.")}</p></div><Clock3 size={19} /></div>
      <div className="timeline-chart" aria-label={t("Baseline and just-in-time sailing duration and anchorage wait")}>
        <div className="chart-meta"><span>{t("TIME FROM DEPARTURE")}</span><span>{t("MODELED FUEL USE")}</span></div>
        {rows.map((row) => <div className="chart-row" key={row.type}>
          <div className="chart-label"><span>{row.title}</span><span className="mono">{row.fuel} t</span></div>
          <div className="bar-track"><span className={`chart-bar ${row.type}`} style={{ width: `${row.transit / targetHours * 100}%` }} /><span className="chart-bar wait" style={{ width: `${row.wait / targetHours * 100}%` }} /></div>
        </div>)}
        <div className="chart-axis mono">{[0, targetHours / 3, targetHours * 2 / 3, targetHours].map((hours) =>
          <span key={hours}>{t("{hours} h", { hours: hours.toFixed(0) })}</span>)}</div>
        <div className="chart-legend"><span><i className="legend-baseline" /> {t("Baseline sailing")}</span><span><i className="legend-jit" /> {t("JIT sailing")}</span><span><i className="legend-wait" /> {t("Anchorage wait")}</span></div>
      </div>
      <div className="slider-block">
        <label htmlFor="berth-wait">{t("Assumed anchorage wait")} <strong className="mono">{t("{hours} h", { hours: waitHours })}</strong></label>
        <input id="berth-wait" type="range" min={0} max={24} value={waitHours} onChange={(event) => onWait(Number(event.target.value))} />
        <div className="slider-labels"><span>{t("Available on arrival")}</span><span>{t("24 h delay")}</span></div>
      </div>
    </section>
    <section className="panel route-card" aria-labelledby="route-title">
      <div className="panel-head"><div><h2 id="route-title">{t("Voyage route")}</h2><p>{t("Modeled distance · {distance} nautical miles", { distance: VOYAGE.distanceNm })}</p></div><MapPin size={19} /></div>
      <RouteMap t={t} />
      <div className="route-footer"><div><span>{t("BASELINE SAILING TIME")}</span><strong>{t("{hours} h", { hours: baselineHours.toFixed(1) })}</strong></div><ArrowRight size={15} /><div><span>{t("JIT SAILING TIME")}</span><strong>{t("{hours} h", { hours: jitHours.toFixed(1) })}</strong></div></div>
    </section>
  </div>;
}
