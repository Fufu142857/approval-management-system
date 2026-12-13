// Only the visible page owns the timer. Ignore late responses after navigation.
type Refresh = (current: () => boolean) => Promise<void>;
let visible = true;
let refresh: Refresh | undefined;
let generation = 0;
let timer: number | undefined;

function schedule() {
  if (timer !== undefined) clearTimeout(timer);
  const id = ++generation;
  const action = refresh;
  if (!visible || !action) return;
  const current = () => generation === id;
  const tick = async () => {
    try {
      await action(current);
    } finally {
      if (current()) timer = setTimeout(tick, 15000);
    }
  };
  void tick();
}

export function foreground(value: boolean) {
  if (visible === value) return;
  visible = value;
  schedule();
}
export function watch(action: Refresh) {
  refresh = action;
  schedule();
  return () => {
    if (refresh === action) {
      refresh = undefined;
      schedule();
    }
  };
}
