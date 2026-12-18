/**
 * Local persistence boundary for the mock backend.
 * Swap the two functions below for an API client when connecting a real server.
 * UI code never touches localStorage directly; it only calls semantic actions in AdminContext.
 */
export function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function writeStored<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be unavailable (private mode, quota); the session still works in memory.
  }
}
