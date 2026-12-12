import { useEffect, useRef, useState } from "react";
import { DayPicker } from "react-day-picker";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { date, wake, type Night } from "../../mobile/src/sleep";

type Props = { nights: Night[]; index: number; select: (index: number) => void };

export function NightPicker({ nights, index, select }: Props) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  const wakeDate = (night: Night) => new Date(wake(night) * 1000);
  // Use the same local wake-up day as the nightly report, including across DST.
  const dates = new Map(nights.map((night, i) => [wakeDate(night).toDateString(), i]));
  const selected = wakeDate(nights[index]);

  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (event.target instanceof Node && !picker.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus();
  }

  return (
    <div className="switch night-switch">
      <button
        aria-label="Older night"
        disabled={index === nights.length - 1}
        onClick={() => select(index + 1)}
      >
        <ChevronLeft />
      </button>
      <div
        className="night-picker"
        ref={picker}
        onKeyDown={(e) => {
          if (open && e.key === "Escape") {
            e.preventDefault();
            close();
          }
        }}
      >
        <button
          className="date-trigger"
          ref={trigger}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <CalendarDays />
          {date(nights[index])}
          <ChevronDown />
        </button>
        {open && (
          <div className="calendar" role="dialog" aria-label="Choose a recorded night">
            <DayPicker
              mode="single"
              required
              autoFocus
              navLayout="around"
              selected={selected}
              defaultMonth={selected}
              startMonth={wakeDate(nights[nights.length - 1])}
              endMonth={wakeDate(nights[0])}
              disabled={(day) => !dates.has(day.toDateString())}
              onSelect={(day) => {
                const next = dates.get(day.toDateString());
                if (next !== undefined) {
                  select(next);
                  close();
                }
              }}
            />
          </div>
        )}
      </div>
      <button aria-label="Newer night" disabled={!index} onClick={() => select(index - 1)}>
        <ChevronRight />
      </button>
    </div>
  );
}
