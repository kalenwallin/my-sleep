import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { DayButton, DayPicker, type DayButtonProps } from "react-day-picker";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import {
  asleepColor,
  asleepKey,
  date,
  duration,
  goalShare,
  timeAsleep,
  wake,
  type Night,
} from "../../mobile/src/sleep";

type Props = { nights: Night[]; index: number; select: (index: number) => void; goal: number };

/** Minutes asleep by wake date, and the goal that fills a bar. */
const Asleep = createContext({ minutes: new Map<string, number>(), goal: 480 });

function Day({ children, ...props }: DayButtonProps) {
  const { minutes, goal } = useContext(Asleep);
  const asleep = minutes.get(props.day.date.toDateString());
  return (
    <DayButton {...props}>
      {children}
      {asleep !== undefined && (
        <span className="sleep-bar">
          <span style={{ width: goalShare(asleep, goal) + "%", background: asleepColor(asleep) }} />
        </span>
      )}
    </DayButton>
  );
}
const components = { DayButton: Day };

export function NightPicker({ nights, index, select, goal }: Props) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  const wakeDate = (night: Night) => new Date(wake(night) * 1000);
  // Use the same local wake-up day as the nightly report, including across DST.
  const dates = new Map(nights.map((night, i) => [wakeDate(night).toDateString(), i]));
  const selected = wakeDate(nights[index]);
  const asleep = useMemo(
    () => ({
      minutes: new Map(
        open ? nights.map((n) => [new Date(wake(n) * 1000).toDateString(), timeAsleep(n)]) : [],
      ),
      goal,
    }),
    [open, nights, goal],
  );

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
            <Asleep.Provider value={asleep}>
              <DayPicker
                mode="single"
                components={components}
                labels={{
                  labelDayButton: (day) => {
                    const m = asleep.minutes.get(day.toDateString());
                    const label = day.toLocaleDateString("en-US", { dateStyle: "full" });
                    return m === undefined ? label : label + ", " + duration(m) + " asleep";
                  },
                }}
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
            </Asleep.Provider>
            <div className="calendar-foot">
              <span>{date(nights[index])}</span>
              <strong>{duration(timeAsleep(nights[index]))} asleep</strong>
            </div>
            <div className="calendar-key">
              {asleepKey.map((k) => (
                <span key={k.text}>
                  <i style={{ background: k.color }} />
                  {k.text}
                </span>
              ))}
              <span>Full bar = {duration(goal)} goal</span>
            </div>
          </div>
        )}
      </div>
      <button aria-label="Newer night" disabled={!index} onClick={() => select(index - 1)}>
        <ChevronRight />
      </button>
    </div>
  );
}
