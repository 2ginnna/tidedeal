"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDownRight, ArrowRight, Clock3, Droplets, Fuel, MapPin, Minus, Plus, RotateCcw, Route, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { analyzeVoyage, usd, voyageTime, VOYAGE } from "@/lib/voyage-model";

type Point = [number, number];
type Land = Point[][][];
type Analysis = ReturnType<typeof analyzeVoyage>;

const ROUTE: Point[] = [[120.25, 22.60], [120.22, 23.85], [120.95, 25.45], [123.0, 28.1], [125.6, 31.3], [127.4, 33.8], [129.04, 35.10]];

function RouteMap() {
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
      for (const [label, point] of [["CHINA", [114.5, 31.4]], ["JAPAN", [135.5, 35.1]], ["EAST CHINA SEA", [127.5, 26.4]]] as [string, Point][]) {
        ctx.fillText(label, ...project(point));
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
      ctx.textAlign = "left";
      for (const [port, point, dx] of [["KAOHSIUNG", ROUTE[0], -80], ["BUSAN", ROUTE.at(-1)!, 11]] as [string, Point, number][]) {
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
        ctx.fillText(port, x + dx, y - 8);
      }
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    return () => observer.disconnect();
  }, [land, zoom]);

  return <div className="map-frame">
    <canvas ref={canvas} role="img" aria-label="Illustrative route from Kaohsiung to Busan through the East China Sea" />
    <div className="map-scale"><span className="map-line" /> Illustrative route</div>
    <div className="zoom-controls" aria-label="Map zoom">
      <Button size="icon" variant="outline" aria-label="Zoom in" onClick={() => setZoom(Math.min(zoom + .2, 1.8))} disabled={zoom >= 1.8}><Plus size={15} /></Button>
      <Button size="icon" variant="outline" aria-label="Zoom out" onClick={() => setZoom(Math.max(zoom - .2, .8))} disabled={zoom <= .8}><Minus size={15} /></Button>
      <Button size="icon" variant="outline" aria-label="Reset zoom" onClick={() => setZoom(1)}><RotateCcw size={13} /></Button>
    </div>
    <small className="map-credit">Made with Natural Earth</small>
  </div>;
}

export function VoyageMetrics({ analysis }: { analysis: Analysis }) {
  const metrics = [
    { label: "Estimated fuel savings", main: usd(analysis.grossSavings), detail: `${analysis.fuelSaved} t less fuel · $${VOYAGE.fuelPrice}/t`, icon: Fuel, accent: true },
    { label: "Port wait avoided", main: `${analysis.avoidedWait.toFixed(1)} h`, detail: `${analysis.remainingWait.toFixed(1)} h remaining`, icon: Timer },
    { label: "Modeled JIT speed", main: `${analysis.speed.toFixed(1)} kn`, detail: `Baseline ${VOYAGE.baselineSpeed.toFixed(1)} kn`, icon: Route },
    { label: "Shared net benefit", main: usd(analysis.sharedGain), detail: "Before performance fee", icon: Droplets },
  ];
  return <div className="metrics" aria-live="polite">
    {metrics.map(({ label, main, detail, icon: Icon, accent }) => <div className={`metric ${accent ? "metric-accent" : ""}`} key={label}>
      <div className="metric-top"><span>{label}</span><Icon size={17} /></div>
      <strong>{main}</strong><span className="metric-detail">{accent && <ArrowDownRight size={14} />}{detail}</span>
    </div>)}
  </div>;
}

export function VoyageVisuals({ analysis, onWait }: { analysis: Analysis; onWait: (wait: number) => void }) {
  const { targetHours, baselineHours, jitHours, waitHours } = analysis;
  const rows = [
    { title: "Sail fast, then wait", transit: baselineHours, wait: waitHours, fuel: VOYAGE.baselineFuel, type: "baseline" },
    { title: "Just-in-time arrival", transit: jitHours, wait: analysis.remainingWait, fuel: analysis.jitFuel, type: "jit" },
  ];
  return <div className="visual-grid">
    <section className="panel analysis-card" aria-labelledby="arrival-title">
      <div className="panel-head"><div><h2 id="arrival-title">Arrival comparison</h2><p>Same berth window, different sailing speeds.</p></div><Clock3 size={19} /></div>
      <div className="timeline-chart" aria-label="Baseline and just-in-time sailing duration and anchorage wait">
        <div className="chart-meta"><span>TIME FROM DEPARTURE</span><span>FUEL USED</span></div>
        {rows.map((row) => <div className="chart-row" key={row.type}>
          <div className="chart-label"><span>{row.title}</span><span className="mono">{row.fuel} t</span></div>
          <div className="bar-track"><span className={`chart-bar ${row.type}`} style={{ width: `${row.transit / targetHours * 100}%` }} /><span className="chart-bar wait" style={{ width: `${row.wait / targetHours * 100}%` }} /></div>
        </div>)}
        <div className="chart-axis mono"><span>0 h</span><span>{(targetHours / 3).toFixed(0)} h</span><span>{(targetHours * 2 / 3).toFixed(0)} h</span><span>{targetHours.toFixed(0)} h</span></div>
        <div className="chart-legend"><span><i className="legend-baseline" /> Baseline sailing</span><span><i className="legend-jit" /> JIT sailing</span><span><i className="legend-wait" /> Anchorage wait</span></div>
      </div>
      <div className="slider-block">
        <label htmlFor="berth-wait">Baseline anchorage wait <strong className="mono">{waitHours} h</strong></label>
        <input id="berth-wait" type="range" min={0} max={24} value={waitHours} onChange={(event) => onWait(Number(event.target.value))} />
        <div className="slider-labels"><span>Available on arrival</span><span>24 h delay</span></div>
      </div>
    </section>
    <section className="panel route-card" aria-labelledby="route-title">
      <div className="panel-head"><div><h2 id="route-title">Voyage route</h2><p>Kaohsiung to Busan · {VOYAGE.distanceNm} nautical miles</p></div><MapPin size={19} /></div>
      <RouteMap />
      <div className="route-footer"><div><span>BASELINE ETA</span><strong>{voyageTime(baselineHours)} UTC</strong></div><ArrowRight size={15} /><div><span>REQUESTED ARRIVAL</span><strong>{voyageTime(targetHours)} UTC</strong></div></div>
    </section>
  </div>;
}
