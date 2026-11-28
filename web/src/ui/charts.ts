// Altitude, density, and drag/thrust charts (uPlot). They share the time axis and the
// cursor. Each colour always means the same thing, and the set was checked for
// colour-blind separation and contrast against the panel background.

import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import { HISTORY_S, type History, type Sample } from './history';

const COLORS = { model: '#338ced', measured: '#e76624', drag: '#00a888', thrust: '#9887ef' };
const INK = '#8b949e';
const GRID = '#262c35';
const FONT = '11px system-ui, sans-serif';
const HEIGHT = 150;
const WINDOW_MIN = HISTORY_S / 60;

interface ChartSeries {
  label: string;
  color: string;
  digits: number;
  value: (s: Sample) => number | null;
  /** Separate points instead of a line. */
  points?: boolean;
}

interface ChartSpec {
  el: HTMLElement;
  series: ChartSeries[];
  /** Include 0 in the vertical range. */
  fromZero?: boolean;
}

function makeChart(spec: ChartSpec): uPlot {
  const axis: uPlot.Axis = {
    stroke: INK,
    font: FONT,
    grid: { stroke: GRID, width: 1 },
    ticks: { stroke: GRID, width: 1, size: 4 },
  };
  const options: uPlot.Options = {
    width: Math.max(1, spec.el.clientWidth),
    height: HEIGHT,
    padding: [8, 8, 0, 0],
    cursor: { sync: { key: 'sim' }, drag: { x: false, y: false }, y: false },
    scales: {
      // Fills from the left, then scrolls.
      x: { time: false, range: (_u, min, max) => [min, Math.max(max, min + WINDOW_MIN)] },
      // Starting slightly below 0 keeps a line at 0 visible.
      y: spec.fromZero ? { range: (_u, _min, max) => [-0.05 * max, 1.1 * max] } : {},
    },
    axes: [{ ...axis, size: 28 }, { ...axis, size: 52 }],
    series: [
      { label: 'Time (min)', value: (_u, v) => (v === null ? '–' : v.toFixed(1)) },
      ...spec.series.map(
        (s): uPlot.Series => ({
          label: s.label,
          stroke: s.color,
          width: 2,
          value: (_u, v) => (v === null ? '–' : v.toFixed(s.digits)),
          ...(s.points
            ? { paths: () => null, points: { show: true, size: 5, width: 0, fill: s.color } }
            : { points: { show: false } }),
        }),
      ),
    ],
  };
  return new uPlot(options, [[], ...spec.series.map(() => [])], spec.el);
}

export class Charts {
  private readonly charts: { spec: ChartSpec; plot: uPlot }[];
  private drawnVersion = -1;

  constructor(altitude: HTMLElement, density: HTMLElement, forces: HTMLElement) {
    const specs: ChartSpec[] = [
      {
        el: altitude,
        series: [{ label: 'Altitude', color: COLORS.model, digits: 3, value: (s) => s.altitudeM / 1e3 }],
      },
      {
        el: density,
        // The model is drawn last, so its line stays visible over the points.
        series: [
          {
            label: 'Firmware (housekeeping)',
            color: COLORS.measured,
            digits: 3,
            points: true,
            value: (s) => (s.measuredKgM3 === null ? null : s.measuredKgM3 * 1e10),
          },
          { label: 'Model', color: COLORS.model, digits: 3, value: (s) => s.densityKgM3 * 1e10 },
        ],
      },
      {
        el: forces,
        fromZero: true,
        series: [
          { label: 'Drag', color: COLORS.drag, digits: 2, value: (s) => s.dragN * 1e3 },
          { label: 'Thrust (no thruster until M4)', color: COLORS.thrust, digits: 2, value: (s) => s.thrustN * 1e3 },
        ],
      },
    ];
    this.charts = specs.map((spec) => ({ spec, plot: makeChart(spec) }));

    const observer = new ResizeObserver(() => {
      for (const { spec, plot } of this.charts) {
        const width = spec.el.clientWidth;
        if (width > 0 && width !== plot.width) plot.setSize({ width, height: HEIGHT });
      }
    });
    for (const { spec } of this.charts) observer.observe(spec.el);
  }

  /** Redraw if there is new data. */
  update(history: History): void {
    if (history.version === this.drawnVersion) return;
    this.drawnVersion = history.version;
    const time = history.samples.map((s) => s.timeS / 60);
    for (const { spec, plot } of this.charts) {
      plot.setData([time, ...spec.series.map((series) => history.samples.map(series.value))]);
    }
  }
}
