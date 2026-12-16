import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { cardClass } from "@/web/components/ui";

function computeRemaining(targetMs: number, nowMs: number) {
  const diff = Math.max(0, targetMs - nowMs);
  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return { diff, days, hours, minutes, seconds };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function CountdownBanner({
  targetDate,
  title,
  finishedText,
  compact = false,
}: {
  targetDate: string | null;
  title: string;
  finishedText: string;
  compact?: boolean;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!targetDate) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [targetDate]);

  if (!targetDate) return null;
  const targetMs = new Date(targetDate).getTime();
  if (!Number.isFinite(targetMs)) return null;

  const { diff, days, hours, minutes, seconds } = computeRemaining(targetMs, nowMs);
  const finished = diff === 0;
  const formattedTarget = new Date(targetMs).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  if (compact) {
    return (
      <div className={`${cardClass} flex flex-wrap items-center justify-between gap-3 px-4 py-3`}>
        <div className="flex items-center gap-2 text-[13px] text-soft">
          <Clock className="h-3.5 w-3.5 text-secreto" />
          <span>{title}</span>
        </div>
        <div className="font-mono text-[14px] text-ink tabular-nums">
          {finished
            ? finishedText
            : `${pad2(days)}d ${pad2(hours)}h ${pad2(minutes)}m ${pad2(seconds)}s`}
        </div>
      </div>
    );
  }

  const units = [
    { label: "Dias", value: pad2(days) },
    { label: "Horas", value: pad2(hours) },
    { label: "Min", value: pad2(minutes) },
    { label: "Seg", value: pad2(seconds) },
  ];

  return (
    <div className={`${cardClass} space-y-4 p-6`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 type-label text-soft">
          <Clock className="h-3.5 w-3.5 text-secreto" />
          {title}
        </span>
        <span className="font-mono text-[11px] text-soft">{formattedTarget}</span>
      </div>

      <div className="grid grid-cols-4 gap-2.5 sm:gap-3">
        {units.map((u) => (
          <div
            key={u.label}
            className="flex flex-col items-center justify-center rounded-lg border border-line bg-surface/70 px-2 py-3.5"
          >
            <span className="font-mono text-[26px] leading-none text-ink tabular-nums sm:text-[32px]">
              {u.value}
            </span>
            <span className="mt-2 type-label text-soft">{u.label}</span>
          </div>
        ))}
      </div>

      {finished ? (
        <p className="text-center font-mono text-[12px] text-ok">{finishedText}</p>
      ) : null}
    </div>
  );
}
