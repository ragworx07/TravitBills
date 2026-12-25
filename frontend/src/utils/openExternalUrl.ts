type TauriInternals = {
  invoke?: <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
};

type TauriWindow = Window & {
  __TAURI_INTERNALS__?: TauriInternals;
};

function tauriInvoke<T>(command: string, args?: Record<string, unknown>) {
  const invoke = (window as TauriWindow).__TAURI_INTERNALS__?.invoke;
  if (!invoke) return null;
  return invoke<T>(command, args);
}

export function isDesktopApp() {
  return Boolean((window as TauriWindow).__TAURI_INTERNALS__?.invoke);
}

/** Opens an https URL in the system browser when running inside the desktop app. */
export async function openExternalUrl(url: string) {
  const opened = tauriInvoke<void>('open_external_url', { url });
  if (!opened) return false;
  await opened;
  return true;
}
