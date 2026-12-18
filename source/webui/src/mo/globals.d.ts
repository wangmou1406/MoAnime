export {};

declare global {
  interface Window {
    io?: (opts?: Record<string, unknown>) => any;
    Hls?: any;
  }
}
