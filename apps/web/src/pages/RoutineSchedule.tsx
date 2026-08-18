import {
  CRON_FREQS,
  type CronFreq,
  type CronPreset,
  type CronUnit,
  cronFromPreset,
  describeCronPreset,
} from "@rakazo/core";

const UNITS: CronUnit[] = ["minutes", "hours", "days"];
const NUMBERS = [1, 2, 3, 5, 10, 15, 30, 45];
const TIMES = [
  "6:00 AM",
  "7:00 AM",
  "8:00 AM",
  "9:00 AM",
  "12:00 PM",
  "3:00 PM",
  "6:00 PM",
  "9:00 PM",
];

const TIMED: CronFreq[] = ["Every day", "Weekdays", "Every week", "Every month"];

// Display labels are localized; the underlying values stay English because
// cronFromPreset/TIMED match them by string.
const FREQ_LABELS: Record<string, string> = {
  "Every hour": "每小时",
  "Every day": "每天",
  Weekdays: "工作日",
  "Every week": "每周",
  "Every month": "每月",
  Interval: "间隔",
  Advanced: "高级",
};
const UNIT_LABELS: Record<string, string> = {
  minutes: "分钟",
  hours: "小时",
  days: "天",
};
function timeLabel(time: string): string {
  if (time.endsWith(" AM")) return `上午 ${time.slice(0, -3)}`;
  if (time.endsWith(" PM")) return `下午 ${time.slice(0, -3)}`;
  return time;
}
function unitLabelZh(unit: string): string {
  return UNIT_LABELS[unit] ?? unit;
}
/** Localize describeCronPreset's English summary without touching core data. */
function zhSummary(lead: string, detail: string): { lead: string; detail: string } {
  const time = (s: string) =>
    s.replace(/(\d{1,2}:\d{2}) AM/, "上午 $1").replace(/(\d{1,2}:\d{2}) PM/, "下午 $1");
  const units = (s: string) =>
    s
      .replace(/\bminutes\b/, "分钟")
      .replace(/\bhours\b/, "小时")
      .replace(/\bdays\b/, "天");
  const full: Record<string, string> = {
    "Every hour": "每小时",
    Cron: "Cron",
    Weekdays: "工作日",
    "Every Monday": "每周一",
    Monthly: "每月 1 日",
    "Every day": "每天",
    Every: "每",
  };
  const dl = detail.replace("on the 1st", "").replace(/^at /, "");
  return { lead: full[lead] ?? lead, detail: time(units(dl)) };
}

export function RoutineSchedule({
  value,
  onChange,
}: {
  value: CronPreset;
  onChange: (next: CronPreset) => void;
}) {
  const presetSummary = describeCronPreset(value);
  const { lead, detail } = zhSummary(presetSummary.lead, presetSummary.detail);
  const times = TIMES.includes(value.time) ? TIMES : [...TIMES, value.time];
  const numbers = NUMBERS.includes(value.n) ? NUMBERS : [...NUMBERS, value.n].sort((a, b) => a - b);

  function patch(partial: Partial<CronPreset>) {
    onChange({ ...value, ...partial });
  }

  return (
    <div className="mt-2 rounded-[13px] border border-[#26262A] p-3">
      <div className="flex items-center gap-2.5 px-0.5">
        <svg
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="#C9C9CE"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="shrink-0"
        >
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
        <span className="text-[14.5px] text-[#ECECEE]">{lead}</span>
        {detail ? <span className="flex-1 text-[14.5px] text-[#85858A]">{detail}</span> : null}
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-[11px] bg-[#16161A] px-2.5 py-2.5 text-[14px] text-[#7A7A80]">
        <select
          className="rk-schedule-select"
          value={value.freq}
          aria-label="频率"
          onChange={(event) => {
            const freq = event.target.value as CronFreq;
            if (freq === "Advanced") {
              patch({ freq, cron: cronFromPreset(value) });
              return;
            }
            patch({ freq });
          }}
        >
          {CRON_FREQS.map((freq) => (
            <option key={freq} value={freq}>
              {FREQ_LABELS[freq] ?? freq}
            </option>
          ))}
        </select>
        {value.freq === "Interval" ? (
          <>
            <span>每</span>
            <select
              className="rk-schedule-select"
              value={String(value.n)}
              aria-label="间隔数量"
              onChange={(event) => patch({ n: Number(event.target.value) })}
            >
              {numbers.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <select
              className="rk-schedule-select"
              value={value.unit}
              aria-label="间隔单位"
              onChange={(event) => patch({ unit: event.target.value as CronUnit })}
            >
              {UNITS.map((unit) => (
                <option key={unit} value={unit}>
                  {unitLabelZh(unit)}
                </option>
              ))}
            </select>
          </>
        ) : null}
        {TIMED.includes(value.freq) ? (
          <>
            <span>于</span>
            <select
              className="rk-schedule-select"
              value={value.time}
              aria-label="一天中的时间"
              onChange={(event) => patch({ time: event.target.value })}
            >
              {times.map((time) => (
                <option key={time} value={time}>
                  {timeLabel(time)}
                </option>
              ))}
            </select>
          </>
        ) : null}
        {value.freq === "Advanced" ? (
          <input
            value={value.cron}
            placeholder="*/3 * * * *"
            aria-label="Cron 表达式"
            onChange={(event) => patch({ cron: event.target.value })}
            className="min-w-[120px] flex-1 rounded-lg border-0 bg-[#24242A] px-2.5 py-1.5 font-mono text-[13.5px] text-[#ECECEE] outline-none"
          />
        ) : null}
      </div>
    </div>
  );
}
