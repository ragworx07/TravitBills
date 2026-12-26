import { useEffect, useRef, useState } from 'react';

/** A form filled from the server. When newer details arrive, they never replace changes that are not saved yet. */
export function useServerForm<T>(blank: T, loaded: T | undefined) {
  const [form, setForm] = useState<T>(blank);
  const shown = useRef<T>(blank);
  useEffect(() => {
    if (!loaded) return;
    const before = JSON.stringify(shown.current);
    shown.current = loaded;
    setForm((now) => (JSON.stringify(now) === before ? loaded : now));
  }, [loaded]);
  return [form, setForm] as const;
}
