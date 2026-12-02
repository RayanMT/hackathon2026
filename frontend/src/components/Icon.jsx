const paths = {
  success: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8 12l3 3 5-6",
  search: "M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-2 5 6 6",
  star: "m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9L12 3Z",
  wrench: "M21 5l-4 4-2-2 4-4a6 6 0 0 0-8 7L4 17a2.1 2.1 0 0 0 3 3l7-7a6 6 0 0 0 7-8Z",
  hospital: "M4 21V5h16v16H4Zm5 0v-4h6v4M12 8v6m-3-3h6",
  timer: "M9 2h6m-3 5v5l3 2m3-8 2-2m1 9a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  hourglass: "M5 3h14M5 21h14M7 3v4l5 5-5 5v4M17 3v4l-5 5 5 5v4",
  check: "m5 12 4 4L19 6",
  fullscreen: "M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6",
  close: "m6 6 12 12M18 6 6 18",
  sun: "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M19 5l-1.5 1.5m-11 11L5 19",
  moon: "M20.5 15A8.8 8.8 0 0 1 9 3.5 9 9 0 1 0 20.5 15Z",
  aqua: "M12 2C8 7 5 10 5 14a7 7 0 0 0 14 0c0-4-3-7-7-12ZM8 15a4 4 0 0 0 4 3",
  overview: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  twin: "M9 3h6v6H9zM3 15h6v6H3zM15 15h6v6h-6zM12 9v3M6 15v-3h12v3",
  citymap: "M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
  feed: "M3 4h18v16H3zM6 12h3l2-4 3 8 2-4h2",
  water: "M12 2C8 7 5 10 5 14a7 7 0 0 0 14 0c0-4-3-7-7-12ZM7 15c2-2 4 2 6 0s3-1 4-1",
  whatif: "M9 3h6M10 3v7l-6 9a1 1 0 0 0 1 2h14a1 1 0 0 0 1-2l-6-9V3M7 15h10",
  recovery: "M12 5v14M5 12h14M3 3h18v18H3z",
  events: "M6 3h12v18H6zM9 8h6M9 12h6M9 16h6",
  assets: "m12 3 9 5v8l-9 5-9-5V8l9-5ZM3 8l9 5 9-5M12 13v8",
  ai: "M4 5h16v12H9l-5 4V5ZM8 11h.01M12 11h.01M16 11h.01",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2",
  it: "M3 4h18v13H3zM8 21h8M12 17v4",
  ot: "M6 6h12v12H6zM9 9h6v6H9zM9 3v3m6-3v3M9 18v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3",
  iot: "M5 8a10 10 0 0 1 14 0M8 12a6 6 0 0 1 8 0M11 16a2 2 0 0 1 2 0M12 20h.01",
  network: "M3 7h18v10H3zM7 12h.01m5 0h.01m5 0h.01",
  power: "m13 2-9 12h7l-1 8 10-12h-7l1-8Z",
  physical: "M4 6v12c0 4 16 4 16 0V6M20 6c0 4-16 4-16 0s16-4 16 0ZM4 12c0 4 16 4 16 0",
  service: "M3 21h18M5 21V9h5m0 12V3h9v18M13 7h3m-3 4h3m-3 4h3",
  target: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 12h.01",
  isolate: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM6 6l12 12",
  play: "m8 5 12 7-12 7V5Z",
  pause: "M9 5v14m6-14v14",
  shield: "m12 2 8 4v6c0 5-8 10-8 10S4 17 4 12V6l8-4Zm-3 10 2 2 4-4",
  arrow: "M4 12h15m-6-6 6 6-6 6",
  warning: "M12 3 2 21h20L12 3Zm0 6v4m0 4h.01",
};

export default function Icon({ name, size = 18 }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}
