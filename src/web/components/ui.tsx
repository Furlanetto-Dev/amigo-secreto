import type { ButtonHTMLAttributes, ReactNode } from "react";
import { personColor, personInitials } from "@/shared/colors";

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export const cardClass = "rounded-xl border border-line bg-panel edge";

export const inputClass =
  "h-11 w-full rounded-md border border-line-hi bg-surface px-3.5 text-[15px] text-ink placeholder:text-faint transition-colors duration-150 hover:border-soft/50 focus:border-ink focus:outline-none disabled:opacity-45";

export const textareaClass =
  "w-full rounded-md border border-line-hi bg-surface px-3.5 py-2.5 text-[15px] text-ink placeholder:text-faint transition-colors duration-150 hover:border-soft/50 focus:border-ink focus:outline-none disabled:opacity-45 resize-y";

export function Logo({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const textSize =
    size === "lg" ? "text-[30px]" : size === "sm" ? "text-[18px]" : "text-[22px]";
  const serifSize =
    size === "lg" ? "text-[34px]" : size === "sm" ? "text-[21px]" : "text-[25px]";
  const dotSize = size === "lg" ? "h-2 w-2" : "h-1.5 w-1.5";

  return (
    <span className="inline-flex items-baseline gap-1.5 select-none">
      <span className={cn("font-semibold tracking-[-0.035em] text-ink", textSize)}>Hype</span>
      <span className={cn("type-accent text-ink", serifSize)}>Secreto</span>
      <span
        className={cn("ml-0.5 inline-block rounded-full bg-secreto align-middle", dotSize)}
        aria-hidden="true"
      />
    </span>
  );
}

export function Avatar({
  name,
  seed,
  size = "md",
}: {
  name: string;
  seed?: string;
  size?: "sm" | "md" | "lg";
}) {
  const bg = personColor(seed ?? name.toLowerCase());
  const dim =
    size === "lg"
      ? "h-12 w-12 text-[15px]"
      : size === "sm"
        ? "h-7 w-7 text-[11px]"
        : "h-9 w-9 text-[12px]";

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-on-accent select-none",
        dim,
      )}
      style={{ backgroundColor: bg }}
      aria-hidden="true"
    >
      {personInitials(name)}
    </span>
  );
}

export function Button({
  variant = "secondary",
  size = "md",
  className,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
}) {
  const variants = {
    primary:
      "bg-accent text-on-accent border border-transparent hover:bg-accent-hi active:translate-y-px",
    secondary:
      "bg-surface text-ink border border-line-hi hover:bg-surface-hi active:translate-y-px",
    ghost:
      "bg-transparent text-soft border border-transparent hover:bg-surface hover:text-ink active:translate-y-px",
    danger:
      "bg-danger/12 text-danger border border-danger/30 hover:bg-danger/20 active:translate-y-px",
  };
  const sizes = {
    sm: "h-9 px-3 text-[13px] rounded-md",
    md: "h-11 px-4 text-[14px] rounded-md",
    lg: "h-12 px-5 text-[15px] rounded-md",
  };

  return (
    <button
      type={type}
      className={cn(
        "inline-flex items-center justify-center gap-2 font-semibold transition-all duration-150 disabled:opacity-45 disabled:active:translate-y-0",
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  );
}

export function Field({
  label,
  hint,
  error,
  right,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  right?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label className="text-[13px] font-medium text-ink">{label}</label>
        {right}
      </div>
      {children}
      {error ? (
        <p className="text-[13px] text-danger">{error}</p>
      ) : hint ? (
        <p className="text-[12px] text-soft">{hint}</p>
      ) : null}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (next: T) => void;
  options: Array<{ value: T; label: string; badge?: string }>;
}) {
  return (
    <div className="inline-flex w-full rounded-lg border border-line bg-surface p-1 sm:w-auto">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={cn(
              "flex flex-1 items-center justify-center gap-2 rounded-md px-3.5 py-2 text-[13px] font-semibold transition-colors duration-150 sm:flex-initial",
              active ? "bg-accent text-on-accent" : "text-soft hover:text-ink",
            )}
          >
            <span>{opt.label}</span>
            {opt.badge ? (
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 font-mono text-[10px]",
                  active ? "bg-on-accent/15 text-on-accent" : "bg-surface-hi text-soft",
                )}
              >
                {opt.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function Badge({
  tone = "neutral",
  children,
}: {
  tone?: "neutral" | "ok" | "warn" | "danger";
  children: ReactNode;
}) {
  const tones = {
    neutral: "border-line-hi bg-surface text-soft",
    ok: "border-ok/30 bg-ok/10 text-ok",
    warn: "border-warn/30 bg-warn/10 text-warn",
    danger: "border-danger/30 bg-danger/10 text-danger",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px]",
        tones[tone],
      )}
    >
      {children}
    </span>
  );
}
