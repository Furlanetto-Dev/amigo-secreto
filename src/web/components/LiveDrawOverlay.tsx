import { type CSSProperties, useEffect, useState } from "react";
import { CheckCircle2, Sparkles } from "lucide-react";
import { PERSON_COLORS, personColor } from "@/shared/colors";
import type { MeResponse } from "@/shared/types";
import { Avatar, Badge, Button } from "@/web/components/ui";

const PARTICLES = Array.from({ length: 22 }, (_, i) => {
  const angle = (i / 22) * Math.PI * 2;
  const radius = 110 + (i % 4) * 34;
  return {
    id: i,
    tx: `${Math.round(Math.cos(angle) * radius)}px`,
    ty: `${Math.round(Math.sin(angle) * radius)}px`,
    rot: `${(i * 41) % 360}deg`,
    color: PERSON_COLORS[i % PERSON_COLORS.length]!,
    delay: `${(i % 5) * 35}ms`,
  };
});

export function LiveDrawOverlay({
  me,
  autoSyncedDraft,
  onDone,
}: {
  me: MeResponse;
  autoSyncedDraft: boolean;
  onDone: () => void;
}) {
  const target = me.target;
  const [stage, setStage] = useState<"rolling" | "revealed">("rolling");
  const [current, setCurrent] = useState<{ id: string; username: string } | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!target) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setStage("revealed");
      return;
    }

    const others = me.participants
      .filter((p) => p.id !== me.user.id)
      .map((p) => ({ id: p.id, username: p.username }));
    const pool = others.length > 0 ? others : [{ id: target.id, username: target.username }];

    const delays = [
      55, 55, 60, 65, 70, 80, 90, 100, 115, 135, 160, 190, 225, 270, 330, 410, 500,
    ];
    const timers: number[] = [];
    let elapsed = 0;

    delays.forEach((delay, idx) => {
      elapsed += delay;
      const id = window.setTimeout(() => {
        const isLast = idx === delays.length - 1;
        if (isLast) {
          setCurrent({ id: target.id, username: target.username });
          setTick((t) => t + 1);
          const doneId = window.setTimeout(() => {
            try {
              localStorage.setItem(`hs_revealed:${me.user.id}:${me.drawnAt ?? "v1"}`, "1");
            } catch {
              // ignora
            }
            setStage("revealed");
          }, 300);
          timers.push(doneId);
          return;
        }
        let pick = pool[idx % pool.length]!;
        if (pool.length > 1 && idx >= delays.length - 3 && pick.id === target.id) {
          pick = pool[(idx + 1) % pool.length]!;
        }
        setCurrent(pick);
        setTick((t) => t + 1);
      }, elapsed);
      timers.push(id);
    });

    return () => {
      for (const t of timers) window.clearTimeout(t);
    };
  }, [me.drawnAt, me.participants, me.user.id, target]);

  if (!target) return null;

  const targetColor = personColor(target.id);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-canvas/95 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
    >
      {stage === "rolling" ? (
        <div className="flex w-full max-w-md flex-col items-center text-center animate-fade-in">
          <Badge tone="ok">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-ok" />
            Sorteio ao vivo
          </Badge>
          <h2 className="type-heading mt-4 text-ink">
            O sorteio <span className="type-accent font-normal text-[33px]">começou</span>
          </h2>
          <p className="mt-1.5 text-[14px] text-soft">
            Embaralhando os participantes agora...
          </p>

          <div
            key={tick}
            className="hs-slot-tick mt-7 flex w-full max-w-xs flex-col items-center gap-3.5 rounded-2xl border bg-panel px-8 py-8 shadow-float"
            style={{ borderColor: current ? personColor(current.id) : "#26262b" }}
          >
            <Avatar
              name={current?.username ?? "?"}
              seed={current?.id ?? "seed"}
              size="lg"
            />
            <span className="type-heading text-ink">{current?.username ?? "..."}</span>
          </div>
        </div>
      ) : (
        <div className="relative flex w-full max-w-md flex-col items-center rounded-2xl border bg-panel px-8 py-10 text-center shadow-float animate-pop" style={{ borderColor: targetColor }}>
          <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
            {PARTICLES.map((p) => (
              <span
                key={p.id}
                className="hs-particle absolute top-1/2 left-1/2 h-2 w-2 rounded-full"
                style={
                  {
                    backgroundColor: p.color,
                    animationDelay: p.delay,
                    "--tx": p.tx,
                    "--ty": p.ty,
                    "--rot": p.rot,
                  } as CSSProperties
                }
              />
            ))}
          </div>

          <span className="type-label text-soft">Você tirou</span>
          <div
            className="mt-5 rounded-full p-1"
            style={{ boxShadow: `0 0 0 2px ${targetColor}` }}
          >
            <Avatar name={target.username} seed={target.id} size="lg" />
          </div>
          <h2 className="type-display mt-4 text-[34px] text-ink">{target.username}</h2>

          {autoSyncedDraft ? (
            <div className="mt-5 inline-flex items-center gap-2 rounded-full border border-ok/30 bg-ok/10 px-3.5 py-1.5 text-[12px] text-ok">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              Seu endereço pré-cadastrado já foi re-criptografado para quem te tirou.
            </div>
          ) : null}

          <div className="mt-7 w-full">
            <Button variant="primary" size="lg" className="w-full" onClick={onDone}>
              <Sparkles className="h-4 w-4" />
              Ver detalhes e endereço
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
