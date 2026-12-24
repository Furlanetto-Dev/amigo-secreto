import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Dices,
  ExternalLink,
  Filter,
  Lock,
  QrCode,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trophy,
  Unlink,
  Users,
  X,
} from "lucide-react";
import { personColor } from "@/shared/colors";
import type { MeResponse, PitacoGuessMap, PitacoStateResponse } from "@/shared/types";
import { api, ApiError } from "@/web/lib/api";
import { Avatar, Badge, Button, cardClass, cn } from "@/web/components/ui";

const ROW_H = 58;
const ROW_GAP = 10;
const JACKPOT_THRESHOLD_CENTS = 7500; // > R$ 75 ativa animação de cassino no pote
const STAGING_POT_STORAGE_KEY = "hype_pitaco_staging_pot_cents";
const STAGING_POT_PRESETS_REAIS = [0, 50, 75, 100, 250, 500] as const;

function readStagingPotOverride(): number | null {
  try {
    const raw = window.sessionStorage.getItem(STAGING_POT_STORAGE_KEY);
    if (raw === null) return null;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
  } catch {
    return null;
  }
}

function buildDigitStrip(targetDigit: number, turns: number): number[] {
  // Índice 0 (topo) é o dígito final; a faixa desliza de baixo para cima? Não:
  // começa em translateY(-(len-1)*100%) e cai para translateY(0%), fazendo os dígitos caírem de cima para baixo!
  const strip: number[] = [targetDigit];
  for (let i = 1; i <= turns; i += 1) {
    strip.push((targetDigit + i) % 10);
  }
  return strip;
}

function CasinoPotDisplay({
  formatted,
  animate,
  runId,
}: {
  formatted: string;
  animate: boolean;
  runId: number;
}) {
  let digitOrder = 0;
  return (
    <span className="inline-flex items-baseline justify-center tabular-nums">
      {Array.from(formatted).map((ch, idx) => {
        if (!animate || ch < "0" || ch > "9") {
          return (
            <span key={`c-${idx}`} className="inline-block">
              {ch === " " ? "\u00A0" : ch}
            </span>
          );
        }
        const order = digitOrder;
        digitOrder += 1;
        const targetDigit = Number(ch);
        const turns = 7 + ((order * 3) % 5);
        const strip = buildDigitStrip(targetDigit, turns);
        const fromEm = -((strip.length - 1) * 1.1);

        return (
          <span
            key={`d-${runId}-${idx}-${ch}`}
            className="inline-block overflow-hidden align-bottom"
            style={{ height: "1.1em", lineHeight: "1.1em" }}
          >
            <span
              className="hs-casino-reel"
              style={
                {
                  "--slot-from": `${fromEm.toFixed(2)}em`,
                  "--slot-dur": `${820 + order * 170}ms`,
                  "--slot-delay": `${order * 70}ms`,
                } as CSSProperties
              }
            >
              {strip.map((d, sIdx) => (
                <span
                  key={sIdx}
                  className="block text-center"
                  style={{ height: "1.1em", lineHeight: "1.1em" }}
                >
                  {d}
                </span>
              ))}
            </span>
          </span>
        );
      })}
    </span>
  );
}

function formatBrl(cents: number): string {
  const reais = cents / 100;
  return reais % 1 === 0
    ? `R$ ${reais.toLocaleString("pt-BR")}`
    : reais.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function randomFillGuesses(
  prev: Record<string, string | null>,
  participantIds: string[],
  ownId: string,
  ownTargetId: string,
): Record<string, string | null> {
  const next: Record<string, string | null> = { ...prev, [ownId]: ownTargetId };
  const assignedReceivers = new Set<string>();
  const unassignedGivers: string[] = [];

  for (const id of participantIds) {
    const r = next[id];
    if (r) assignedReceivers.add(r);
    else unassignedGivers.push(id);
  }
  const availableReceivers = participantIds.filter((id) => !assignedReceivers.has(id));

  const editableTotal = Math.max(1, participantIds.length - 1);
  const assignedEditable = editableTotal - unassignedGivers.length;
  const shouldReshuffleAll =
    unassignedGivers.length === 0 || assignedEditable / editableTotal > 0.9;

  if (!shouldReshuffleAll) {
    for (let attempt = 0; attempt < 120; attempt += 1) {
      const pool = [...availableReceivers];
      for (let i = pool.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j]!, pool[i]!];
      }
      if (unassignedGivers.every((g, idx) => pool[idx] !== g)) {
        unassignedGivers.forEach((g, idx) => {
          next[g] = pool[idx] ?? null;
        });
        return next;
      }
    }
  }

  // Todos já preenchidos (ou fallback): re-sorteia todos os editáveis mantendo apenas o próprio par
  const editableGivers = participantIds.filter((id) => id !== ownId);
  const editableReceivers = participantIds.filter((id) => id !== ownTargetId);
  for (let attempt = 0; attempt < 160; attempt += 1) {
    const pool = [...editableReceivers];
    for (let i = pool.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j]!, pool[i]!];
    }
    if (
      editableGivers.every((g, idx) => pool[idx] !== g) &&
      (editableGivers.length <= 2 ||
        editableGivers.some((g, idx) => pool[idx] !== prev[g]))
    ) {
      const fresh: Record<string, string | null> = { [ownId]: ownTargetId };
      editableGivers.forEach((g, idx) => {
        fresh[g] = pool[idx] ?? null;
      });
      return fresh;
    }
  }

  return next;
}

export function PitacoTab({ me }: { me: MeResponse }) {
  const [state, setState] = useState<PitacoStateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [guesses, setGuesses] = useState<Record<string, string | null>>({});
  const [dirty, setDirty] = useState(false);
  const [selectedGiverId, setSelectedGiverId] = useState<string | null>(null);
  const [hoveredTargetId, setHoveredTargetId] = useState<string | null>(null);
  const [hoveredGiverId, setHoveredGiverId] = useState<string | null>(null);
  const [onlyUnlinked, setOnlyUnlinked] = useState(false);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const [svgWidth, setSvgWidth] = useState(260);
  const [stagingPotOverrideCents, setStagingPotOverrideCents] = useState<number | null>(() =>
    readStagingPotOverride(),
  );
  const [showStagingPotBar, setShowStagingPotBar] = useState(false);
  const [stagingPotInput, setStagingPotInput] = useState("");
  const [reelRunId, setReelRunId] = useState(1);
  const [dragCord, setDragCord] = useState<{
    giverId: string;
    x: number;
    y: number;
    moved: boolean;
    hoverTargetId: string | null;
  } | null>(null);
  const dragStartRef = useRef<{ clientX: number; clientY: number } | null>(null);
  const suppressClickRef = useRef(false);

  const [saving, setSaving] = useState(false);
  const [syncingPayment, setSyncingPayment] = useState(false);
  const [showPaymentStep, setShowPaymentStep] = useState(false);
  const [copiedMyName, setCopiedMyName] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [inspectRankingUserId, setInspectRankingUserId] = useState<string | null>(null);

  const players = me.participants;
  const meId = me.user.id;
  const myTargetId = me.target?.id ?? null;

  const hydrateBoard = useCallback(
    (saved: PitacoGuessMap | null) => {
      const next: Record<string, string | null> = {};
      for (const p of players) {
        if (p.id === meId) {
          next[p.id] = myTargetId;
        } else {
          next[p.id] = saved?.[p.id] ?? null;
        }
      }
      setGuesses(next);
      setDirty(false);
      const firstEmpty = players.find((p) => p.id !== meId && !next[p.id])?.id ?? null;
      setSelectedGiverId(firstEmpty);
    },
    [meId, myTargetId, players],
  );

  const loadPitaco = useCallback(
    async (keepLocalEdits = false) => {
      try {
        const data = await api.getPitaco();
        setState(data);
        setError(null);
        if (!keepLocalEdits) {
          hydrateBoard(data.me.guesses);
        }
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "Erro ao carregar o Pitaco.");
      } finally {
        setLoading(false);
      }
    },
    [hydrateBoard],
  );

  useEffect(() => {
    let cancelled = false;
    async function init() {
      // Se voltou do checkout LivePix (?pitaco=paid), já tenta reconciliar automaticamente
      const params = new URLSearchParams(window.location.search);
      if (params.get("pitaco") === "paid") {
        setSyncingPayment(true);
        try {
          const syncRes = await api.syncPitacoPayment();
          if (!cancelled && syncRes.paid) {
            setNotice("Pagamento confirmado via LivePix! Seu acesso ao Pitaco foi liberado.");
          }
        } catch {
          // ignora e carrega estado atual
        } finally {
          if (!cancelled) setSyncingPayment(false);
        }
        const url = new URL(window.location.href);
        url.searchParams.delete("pitaco");
        window.history.replaceState(null, "", url.pathname + url.search + url.hash);
      }
      if (!cancelled) {
        await loadPitaco(false);
      }
    }
    void init();
    return () => {
      cancelled = true;
    };
  }, [loadPitaco]);

  const playerMap = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const assignedReceivers = useMemo(
    () => new Set(Object.values(guesses).filter(Boolean) as string[]),
    [guesses],
  );
  const paidUserSet = useMemo(
    () => new Set(state?.paidUserIds ?? []),
    [state?.paidUserIds],
  );

  const totalEditable = Math.max(0, players.length - 1);
  const filledEditable = players.filter((p) => p.id !== meId && Boolean(guesses[p.id])).length;
  const isComplete = totalEditable > 0 && filledEditable === totalEditable;
  const isLocked = Boolean(state?.lockedAt || state?.revealedAt);

  const visibleGivers = useMemo(
    () => (onlyUnlinked && !isLocked ? players.filter((p) => !guesses[p.id]) : players),
    [guesses, isLocked, onlyUnlinked, players],
  );
  const visibleTargets = useMemo(
    () =>
      onlyUnlinked && !isLocked
        ? players.filter((p) => !assignedReceivers.has(p.id))
        : players,
    [assignedReceivers, isLocked, onlyUnlinked, players],
  );

  const maxRows = Math.max(visibleGivers.length, visibleTargets.length, 1);
  const boardHeight = maxRows * ROW_H + (maxRows - 1) * ROW_GAP;
  const giverIdxMap = useMemo(
    () => new Map(visibleGivers.map((p, i) => [p.id, i])),
    [visibleGivers],
  );
  const targetIdxMap = useMemo(
    () => new Map(visibleTargets.map((p, i) => [p.id, i])),
    [visibleTargets],
  );

  function rowCenterY(idx: number) {
    return idx * (ROW_H + ROW_GAP) + ROW_H / 2;
  }

  const assignPair = useCallback(
    (giverId: string, receiverId: string | null) => {
      if (isLocked || giverId === meId || !myTargetId) return;
      if (receiverId === giverId || receiverId === myTargetId) return;

      setGuesses((prev) => {
        const next = { ...prev };
        if (receiverId) {
          for (const [g, r] of Object.entries(next)) {
            if (g !== meId && r === receiverId) {
              next[g] = null;
            }
          }
        }
        next[giverId] = receiverId;
        return next;
      });
      setDirty(true);
      setNotice(null);
      setError(null);
    },
    [isLocked, meId, myTargetId],
  );

  // Mede a largura real do SVG central para a corda e a bolinha da ponta ficarem sem distorção
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const update = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 20) setSvgWidth(Math.round(w));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [state?.me.hasPaid, visibleGivers.length]);

  // Ambiente de staging permite simular o valor do pote e ativa animação > R$ 0 (prod: > R$ 75)
  const isStagingEnv =
    window.location.hostname.startsWith("staging.") ||
    window.location.hostname === "localhost" ||
    window.location.hostname === "127.0.0.1" ||
    (state !== null && state.entryFeeCents < 2500);
  const realPotCents = state?.potCents ?? 0;
  const effectivePotCents =
    isStagingEnv && stagingPotOverrideCents !== null ? stagingPotOverrideCents : realPotCents;
  const jackpotThresholdCents = isStagingEnv ? 0 : JACKPOT_THRESHOLD_CENTS;
  const isJackpotPot = effectivePotCents > jackpotThresholdCents;

  useEffect(() => {
    if (isJackpotPot) {
      setReelRunId((n) => n + 1);
    }
  }, [effectivePotCents, isJackpotPot]);

  function applyStagingPotReais(reais: number) {
    const cents = Math.max(0, Math.round(reais * 100));
    setStagingPotOverrideCents(cents);
    setStagingPotInput(String(cents / 100));
    setReelRunId((n) => n + 1);
    try {
      window.sessionStorage.setItem(STAGING_POT_STORAGE_KEY, String(cents));
    } catch {
      // ignora se sessionStorage indisponível
    }
  }

  function clearStagingPotOverride() {
    setStagingPotOverrideCents(null);
    setStagingPotInput(String(realPotCents / 100));
    setReelRunId((n) => n + 1);
    try {
      window.sessionStorage.removeItem(STAGING_POT_STORAGE_KEY);
    } catch {
      // ignora
    }
  }

  // Listeners globais enquanto o usuário clica e arrasta uma corda
  const isDragging = dragCord !== null;
  useEffect(() => {
    if (!isDragging) return;

    function resolveTargetUnderPoint(clientX: number, clientY: number, giverId: string): string | null {
      const el = document.elementFromPoint(clientX, clientY);
      const targetBtn = el?.closest<HTMLElement>("[data-pitaco-target-id]");
      const tid = targetBtn?.dataset.pitacoTargetId ?? null;
      if (!tid || tid === giverId || tid === myTargetId) return null;
      return tid;
    }

    function handlePointerMove(e: PointerEvent) {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return;
      const start = dragStartRef.current;
      const dist = start ? Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) : 99;
      setDragCord((prev) => {
        if (!prev) return null;
        const moved = prev.moved || dist > 6;
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        const hoverTargetId = moved
          ? resolveTargetUnderPoint(e.clientX, e.clientY, prev.giverId)
          : null;
        return { ...prev, x, y, moved, hoverTargetId };
      });
    }

    function handlePointerUp(e: PointerEvent) {
      setDragCord((prev) => {
        if (!prev) return null;
        if (prev.moved) {
          suppressClickRef.current = true;
          window.setTimeout(() => {
            suppressClickRef.current = false;
          }, 0);
          const dropTargetId = resolveTargetUnderPoint(e.clientX, e.clientY, prev.giverId);
          if (dropTargetId) {
            assignPair(prev.giverId, dropTargetId);
            const nextUnlinked = players.find(
              (p) => p.id !== meId && p.id !== prev.giverId && !guesses[p.id],
            );
            setSelectedGiverId(nextUnlinked?.id ?? null);
          }
        }
        return null;
      });
      dragStartRef.current = null;
    }

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, [assignPair, guesses, isDragging, meId, myTargetId, players]);

  function handleTargetClick(targetId: string) {
    if (isLocked || !selectedGiverId || selectedGiverId === meId) return;
    if (targetId === selectedGiverId || targetId === myTargetId) return;

    assignPair(selectedGiverId, targetId);
    const nextUnlinked = players.find(
      (p) => p.id !== meId && p.id !== selectedGiverId && !guesses[p.id],
    );
    setSelectedGiverId(nextUnlinked?.id ?? null);
  }

  function handleRandomFill() {
    if (isLocked || !myTargetId) return;
    setGuesses((prev) =>
      randomFillGuesses(
        prev,
        players.map((p) => p.id),
        meId,
        myTargetId,
      ),
    );
    setDirty(true);
    setSelectedGiverId(null);
    setNotice(null);
    setError(null);
  }

  function handleClear() {
    if (isLocked || !myTargetId) return;
    const cleared: Record<string, string | null> = {};
    for (const p of players) {
      cleared[p.id] = p.id === meId ? myTargetId : null;
    }
    setGuesses(cleared);
    setDirty(true);
    setOnlyUnlinked(false);
    setSelectedGiverId(players.find((p) => p.id !== meId)?.id ?? null);
    setNotice(null);
    setError(null);
  }

  async function handleSave() {
    if (!isComplete || isLocked) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const payload: PitacoGuessMap = {};
      for (const p of players) {
        if (p.id === meId) continue;
        const r = guesses[p.id];
        if (r) payload[p.id] = r;
      }
      const res = await api.savePitacoGuesses(payload);
      setDirty(false);
      setNotice(
        `Pitaco salvo sigilosamente às ${new Date(res.guessesSavedAt).toLocaleTimeString("pt-BR", {
          hour: "2-digit",
          minute: "2-digit",
        })}. Você pode editar até o organizador travar o bolão.`,
      );
      await loadPitaco(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Erro ao salvar seu Pitaco.");
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    const pageUrl = state?.livepixPageUrl;
    if (!showPaymentStep || !pageUrl) return;
    let cancelled = false;
    QRCode.toDataURL(pageUrl, {
      width: 240,
      margin: 2,
      color: {
        dark: "#0b0b0d",
        light: "#ededf0",
      },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [showPaymentStep, state?.livepixPageUrl]);

  // Verifica automaticamente a cada 6s enquanto o painel do QR Code está aberto
  useEffect(() => {
    if (!showPaymentStep || !state || state.me.hasPaid || !state.livepixConfigured) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await api.syncPitacoPayment();
        if (res.paid) {
          setNotice("Pix identificado pelo seu nome! Seu acesso ao Pitaco foi liberado.");
          setShowPaymentStep(false);
          await loadPitaco(false);
        }
      } catch {
        // ignora erro temporário de rede
      }
    }, 6000);
    return () => window.clearInterval(timer);
  }, [loadPitaco, showPaymentStep, state]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  async function handleCopyMyName() {
    await navigator.clipboard.writeText(me.user.username);
    setCopiedMyName(true);
    setToastMessage(`"${me.user.username}" copiado! Cole no campo Nome do LivePix.`);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setCopiedMyName(false);
      setToastMessage(null);
    }, 2600);
  }

  async function handleCheckPayment() {
    setSyncingPayment(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.syncPitacoPayment();
      if (res.paid) {
        setNotice("Pix confirmado pelo seu nome! Seu acesso ao Pitaco foi liberado.");
        setShowPaymentStep(false);
        await loadPitaco(false);
      } else {
        setNotice(
          `Ainda não encontramos um Pix de ${formatBrl(state?.entryFeeCents ?? 2500)} com o nome "${me.user.username}". Se acabou de pagar, aguarde alguns segundos e clique novamente (ou peça ao organizador para liberar).`,
        );
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Erro ao verificar pagamento.");
    } finally {
      setSyncingPayment(false);
    }
  }

  if (!myTargetId) {
    return (
      <div className={`${cardClass} p-6 text-center text-[14px] text-soft`}>
        O Pitaco abre assim que o sorteio estiver ativo para sua conta.
      </div>
    );
  }

  if (loading || !state) {
    return (
      <div className={`${cardClass} p-8 text-center text-[14px] text-soft`}>
        Carregando Pitaco...
      </div>
    );
  }

  // --- FASE REVELADA: Placar oficial + Gabarito ---
  if (state.revealedAt && state.reveal) {
    const winner = state.reveal.ranking.find((r) => r.isWinner) ?? null;
    const inspectedRow =
      state.reveal.ranking.find((r) => r.userId === inspectRankingUserId) ??
      state.reveal.ranking.find((r) => r.userId === meId) ??
      winner;

    return (
      <div className="space-y-4 animate-fade-in">
        {winner ? (
          <div
            className={`${cardClass} relative overflow-hidden border-secreto/40 bg-secreto/[0.06] p-6`}
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-full border border-secreto/40 bg-secreto/15 text-secreto">
                  <Trophy className="h-6 w-6" />
                </div>
                <div>
                  <span className="type-label text-secreto">Vencedor do Pitaco</span>
                  <h1 className="type-heading mt-1 text-ink">
                    {winner.username}{" "}
                    <span className="type-accent font-normal text-[31px] text-secreto">
                      levou {formatBrl(state.potCents)}
                    </span>
                  </h1>
                  <p className="mt-1 text-[13px] text-soft">
                    {winner.correctCount} de {winner.totalPossible} pares acertados
                    {winner.guessesSavedAt
                      ? ` · salvo em ${new Date(winner.guessesSavedAt).toLocaleString("pt-BR")}`
                      : ""}
                  </p>
                </div>
              </div>
              <Badge tone="ok">
                {state.paidUserIds.length} no bolão · Pote {formatBrl(state.potCents)}
              </Badge>
            </div>
          </div>
        ) : (
          <div className={`${cardClass} p-6 text-center text-soft`}>
            Pitaco revelado · nenhum palpite completo foi registrado antes do fechamento.
          </div>
        )}

        <div className="grid gap-4 lg:grid-cols-[1fr_1.15fr] lg:items-start">
          {/* Ranking */}
          <div className={`${cardClass} overflow-hidden`}>
            <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
              <span className="type-label text-soft">Classificação final</span>
              <span className="font-mono text-[11px] text-faint">
                Desempate: quem salvou primeiro
              </span>
            </div>
            <ul className="divide-y divide-line">
              {state.reveal.ranking.map((row) => {
                const selected = inspectedRow?.userId === row.userId;
                return (
                  <li key={row.userId}>
                    <button
                      type="button"
                      onClick={() => setInspectRankingUserId(row.userId)}
                      className={cn(
                        "flex w-full items-center justify-between gap-3 px-5 py-3 text-left transition-colors",
                        selected ? "bg-surface-hi" : "hover:bg-surface/60",
                      )}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={cn(
                            "w-6 font-mono text-[12px] font-semibold",
                            row.isWinner ? "text-secreto" : "text-faint",
                          )}
                        >
                          #{row.rank}
                        </span>
                        <Avatar name={row.username} seed={row.userId} size="sm" />
                        <div className="min-w-0">
                          <p className="truncate text-[14px] font-semibold text-ink">
                            {row.username}
                            {row.userId === meId ? (
                              <span className="ml-1.5 font-mono text-[10px] text-soft">
                                (você)
                              </span>
                            ) : null}
                          </p>
                          <p className="font-mono text-[10px] text-faint">
                            {row.guessesSavedAt
                              ? `Salvo ${new Date(row.guessesSavedAt).toLocaleString("pt-BR")}`
                              : "Não enviou palpite"}
                          </p>
                        </div>
                      </div>
                      <Badge tone={row.isWinner ? "ok" : "neutral"}>
                        {row.correctCount}/{row.totalPossible}
                      </Badge>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Gabarito oficial + comparação */}
          <div className={`${cardClass} overflow-hidden`}>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5">
              <span className="type-label text-soft">Gabarito oficial do sorteio</span>
              {inspectedRow ? (
                <span className="font-mono text-[11px] text-soft">
                  Comparando com: <strong className="text-ink">{inspectedRow.username}</strong>
                </span>
              ) : null}
            </div>
            <ul className="divide-y divide-line">
              {state.reveal.officialPairs.map((pair) => {
                const guessedId =
                  inspectedRow && pair.giverId !== inspectedRow.userId
                    ? inspectedRow.guesses?.[pair.giverId] ?? null
                    : null;
                const guessedName = guessedId ? playerMap.get(guessedId)?.username : null;
                const isOwnRow = inspectedRow?.userId === pair.giverId;
                const isHit = !isOwnRow && guessedId === pair.receiverId;

                return (
                  <li
                    key={pair.giverId}
                    className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 text-[13px]"
                  >
                    <div className="flex items-center gap-2">
                      <Avatar name={pair.giverUsername} seed={pair.giverId} size="sm" />
                      <strong className="text-ink">{pair.giverUsername}</strong>
                      <span className="font-mono text-faint">→</span>
                      <strong className="text-ink">{pair.receiverUsername}</strong>
                    </div>

                    {inspectedRow ? (
                      isOwnRow ? (
                        <span className="font-mono text-[10px] text-faint">próprio par</span>
                      ) : isHit ? (
                        <Badge tone="ok">
                          <Check className="h-3 w-3" />
                          Acertou
                        </Badge>
                      ) : guessedName ? (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-danger/85">
                          <X className="h-3 w-3" />
                          chutou {guessedName}
                        </span>
                      ) : (
                        <span className="font-mono text-[10px] text-faint">—</span>
                      )
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      </div>
    );
  }

  // --- GATE DE ENTRADA (NÃO PAGO) ---
  if (!state.me.hasPaid) {
    const paidPlayers = players.filter((p) => paidUserSet.has(p.id));
    const inlineCopyChip = (
      <button
        type="button"
        onClick={() => void handleCopyMyName()}
        title="Clique para copiar seu nome cadastrado"
        className="mx-0.5 inline-flex items-center gap-1.5 rounded-md border border-line-hi bg-surface px-2 py-0.5 align-baseline font-mono text-[12px] font-semibold text-ink transition-colors hover:border-secreto/60 hover:bg-surface-hi active:translate-y-px"
      >
        <span>{me.user.username}</span>
        {copiedMyName ? (
          <Check className="h-3 w-3 text-secreto" />
        ) : (
          <Copy className="h-3 w-3 text-soft" />
        )}
      </button>
    );

    return (
      <div className="space-y-4 animate-fade-in">
        {toastMessage ? (
          <div
            role="status"
            className="fixed right-5 bottom-5 z-50 flex items-center gap-2 rounded-lg border border-secreto/40 bg-panel px-4 py-2.5 text-[13px] font-medium text-ink shadow-float animate-fade-in"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 text-secreto" />
            <span>{toastMessage}</span>
          </div>
        ) : null}
        {error ? (
          <div className="rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-[13px] text-danger">
            {error}
          </div>
        ) : null}
        {notice ? (
          <div className="rounded-lg border border-warn/35 bg-warn/10 px-4 py-3 text-[13px] text-warn">
            {notice}
          </div>
        ) : null}

        <div
          className={`${cardClass} relative overflow-hidden p-6 sm:p-8`}
          style={{
            backgroundImage: "radial-gradient(rgb(255 255 255 / 0.055) 1px, transparent 1px)",
            backgroundSize: "16px 16px",
          }}
        >
          <div className="mx-auto max-w-xl space-y-5 rounded-xl border border-line-hi bg-panel/95 p-6 backdrop-blur-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge tone="ok">
                <Trophy className="h-3 w-3" />
                BOLÃO DO PITACO
              </Badge>
              <div className="flex items-center gap-2">
                <Badge tone={isJackpotPot ? "warn" : "neutral"}>
                  Pote atual: {formatBrl(effectivePotCents)}
                </Badge>
                {isStagingEnv ? (
                  <button
                    type="button"
                    onClick={() => {
                      setStagingPotInput(String(effectivePotCents / 100));
                      setShowStagingPotBar((v) => !v);
                    }}
                    className="inline-flex h-6 items-center gap-1 rounded-full border border-warn/40 bg-warn/10 px-2 font-mono text-[10px] font-medium text-warn transition-colors hover:bg-warn/20"
                  >
                    <SlidersHorizontal className="h-3 w-3" />
                    Setar pote
                  </button>
                ) : null}
              </div>
            </div>

            {isStagingEnv && showStagingPotBar ? (
              <div className="space-y-2 rounded-lg border border-warn/35 bg-warn/[0.06] p-3">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const parsed = Number(stagingPotInput.replace(",", "."));
                    if (Number.isFinite(parsed) && parsed >= 0) {
                      applyStagingPotReais(parsed);
                    }
                  }}
                  className="flex flex-wrap items-center gap-2"
                >
                  <span className="font-mono text-[11px] text-warn">Staging · Pote (R$):</span>
                  <input
                    type="number"
                    min={0}
                    step="1"
                    value={stagingPotInput}
                    onChange={(e) => setStagingPotInput(e.target.value)}
                    className="h-8 w-24 rounded-md border border-line-hi bg-canvas px-2.5 font-mono text-[12px] text-ink outline-none focus:border-warn"
                    placeholder="100"
                  />
                  <Button type="submit" variant="secondary" size="sm">
                    Aplicar
                  </Button>
                  {stagingPotOverrideCents !== null ? (
                    <button
                      type="button"
                      onClick={clearStagingPotOverride}
                      className="font-mono text-[11px] text-soft underline underline-offset-4 hover:text-ink"
                    >
                      Real ({formatBrl(realPotCents)})
                    </button>
                  ) : null}
                </form>
                <div className="flex flex-wrap gap-1.5">
                  {STAGING_POT_PRESETS_REAIS.map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => applyStagingPotReais(val)}
                      className={cn(
                        "rounded border px-2 py-0.5 font-mono text-[10px] transition-colors",
                        effectivePotCents === val * 100
                          ? "border-warn bg-warn/20 text-warn"
                          : "border-line-hi bg-surface text-soft hover:text-ink",
                      )}
                    >
                      R$ {val}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="space-y-1.5">
              <h1 className="type-heading text-ink">
                Acerte os <span className="type-accent font-normal text-[33px]">pares</span> e leve
                o pote
              </h1>
              <p className="text-[14px] text-soft">
                Ligue cada participante a quem você acha que ele tirou. Quem acertar mais pares
                leva <strong className="text-ink">100% do pote</strong>!
              </p>
            </div>

            <ul className="space-y-1.5 rounded-lg border border-line bg-surface/60 px-4 py-3 text-[13px] text-soft">
              <li>
                • <strong className="text-ink">Entrada:</strong>{" "}
                {formatBrl(state.entryFeeCents)} via LivePix (cai direto no pote do grupo).
              </li>
              <li>
                • <strong className="text-ink">Sigilo e edição:</strong> palpites secretos; edite
                quantas vezes quiser até o organizador travar no dia da revelação.
              </li>
              <li>
                • <strong className="text-ink">Pontuação e desempate:</strong> 1 ponto por par
                certo (seu próprio par já vem travado e não conta ponto). Empate vai para quem
                salvou a versão vencedora primeiro.
              </li>
            </ul>

            <div className="space-y-3">
              {!showPaymentStep ? (
                <Button
                  variant="primary"
                  size="lg"
                  className="w-full"
                  onClick={() => {
                    setShowPaymentStep(true);
                    setNotice(null);
                    setError(null);
                  }}
                >
                  <QrCode className="h-4 w-4" />
                  Entrar no Pitaco · {formatBrl(state.entryFeeCents)}
                  <ArrowRight className="h-4 w-4" />
                </Button>
              ) : (
                <div className="space-y-4 rounded-xl border border-secreto/35 bg-surface/80 p-5 animate-fade-in">
                  <div className="flex items-center justify-between gap-2">
                    <span className="type-label text-secreto">Como liberar seu acesso</span>
                    <button
                      type="button"
                      onClick={() => setShowPaymentStep(false)}
                      className="font-mono text-[11px] text-soft hover:text-ink"
                    >
                      Voltar
                    </button>
                  </div>

                  {/* Instruções com box inline clicável estilo GitHub/Cloudflare + QR Code */}
                  <div className="space-y-3 rounded-lg border border-line-hi bg-panel p-4">
                    <p className="text-[13px] leading-relaxed text-soft">
                      Clique para copiar seu nome {inlineCopyChip}, cole exatamente no campo{" "}
                      <strong className="text-ink">Nome</strong> do LivePix e envie{" "}
                      <strong className="text-secreto">{formatBrl(state.entryFeeCents)}</strong>{" "}
                      para liberar seu acesso automaticamente.
                    </p>

                    {state.livepixPageUrl ? (
                      <div className="flex flex-col items-center gap-4 pt-1 sm:flex-row sm:items-start">
                        <div className="flex h-[156px] w-[156px] shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line-hi bg-ink p-2">
                          {qrDataUrl ? (
                            <img
                              src={qrDataUrl}
                              alt="QR Code da página LivePix"
                              className="h-full w-full rounded-md"
                            />
                          ) : (
                            <QrCode className="h-10 w-10 text-on-accent/40" />
                          )}
                        </div>
                        <div className="flex-1 space-y-2.5 text-[12px] text-soft">
                          <p>
                            Escaneie o QR Code ao lado com a câmera do celular ou abra o LivePix
                            pelo botão abaixo.
                          </p>
                          <a
                            href={state.livepixPageUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-md border border-line-hi bg-surface px-3 text-[13px] font-semibold text-ink transition-colors hover:bg-surface-hi"
                          >
                            Abrir LivePix
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                          <p className="font-mono text-[10px] text-faint break-all">
                            {state.livepixPageUrl}
                          </p>
                        </div>
                      </div>
                    ) : (
                      <p className="text-[12px] text-soft">
                        Faça o Pix de{" "}
                        <strong className="text-ink">{formatBrl(state.entryFeeCents)}</strong> no
                        LivePix do organizador usando {inlineCopyChip} no campo{" "}
                        <strong className="text-ink">Nome</strong> e avise para liberar no painel.
                      </p>
                    )}
                  </div>

                  {/* Passo 3: Verificação automática / manual */}
                  {state.livepixConfigured ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-secreto">
                        <RefreshCw className="h-3 w-3 animate-spin" />
                        Aguardando confirmação automática...
                      </span>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={syncingPayment}
                        onClick={() => void handleCheckPayment()}
                      >
                        <RefreshCw
                          className={cn("h-3.5 w-3.5", syncingPayment && "animate-spin")}
                        />
                        {syncingPayment ? "Verificando..." : "Já paguei · verificar agora"}
                      </Button>
                    </div>
                  ) : null}
                </div>
              )}
            </div>

            {paidPlayers.length > 0 ? (
              <div className="border-t border-line pt-3.5">
                <p className="mb-2 inline-flex items-center gap-1.5 font-mono text-[11px] text-faint">
                  <Users className="h-3 w-3" />
                  Já entraram no bolão ({paidPlayers.length}/{players.length}):
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {paidPlayers.map((p) => (
                    <span
                      key={p.id}
                      className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[12px] text-soft"
                    >
                      <Avatar name={p.username} seed={p.id} size="sm" />
                      {p.username}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  // --- TABULEIRO DE CONEXÕES (PAGO E ATIVO) ---
  const activeDragGiverId = dragCord?.moved ? dragCord.giverId : null;
  const activeFocusGiver = activeDragGiverId ?? hoveredGiverId ?? selectedGiverId;

  return (
    <div className="space-y-4 animate-fade-in">
      {error ? (
        <div className="rounded-lg border border-danger/30 bg-danger/10 px-4 py-3 text-[13px] text-danger">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-ok/35 bg-ok/10 px-4 py-3 text-[13px] text-ok">
          <span className="inline-flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {notice}
          </span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="font-mono text-[11px] underline underline-offset-4"
          >
            OK
          </button>
        </div>
      ) : null}

      {/* Header do Pitaco */}
      <div className={`${cardClass} flex flex-wrap items-center justify-between gap-4 px-5 py-4`}>
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="type-label text-secreto">
              {isLocked ? "Pitaco Travado · Aguardando Revelação" : "Bolão do Pitaco"}
            </span>
            <span className="font-mono text-[11px] text-faint">·</span>
            <span
              className={cn(
                "font-mono text-[11px]",
                isJackpotPot ? "hs-jackpot-pill font-semibold" : "text-secreto",
              )}
            >
              Pote {formatBrl(effectivePotCents)}
            </span>
            <span className="font-mono text-[11px] text-faint">·</span>
            <span className="font-mono text-[11px] text-soft">
              {state.paidUserIds.length} no bolão
            </span>
          </div>
          <h1 className="type-heading-sm text-ink">
            {isLocked
              ? "Palpites travados até o organizador revelar o placar"
              : activeDragGiverId
                ? `Solte em quem ${playerMap.get(activeDragGiverId)?.username ?? ""} tirou`
                : selectedGiverId
                  ? `Ligue ${playerMap.get(selectedGiverId)?.username ?? ""} a quem ele tirou`
                  : "Clique ou arraste da esquerda para a direita para conectar"}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isStagingEnv ? (
            <button
              type="button"
              onClick={() => {
                setStagingPotInput(String(effectivePotCents / 100));
                setShowStagingPotBar((v) => !v);
              }}
              className={cn(
                "inline-flex h-9 items-center gap-1.5 rounded-md border px-3 font-mono text-[11px] transition-colors",
                showStagingPotBar || stagingPotOverrideCents !== null
                  ? "border-warn/60 bg-warn/15 text-warn"
                  : "border-warn/35 bg-warn/[0.06] text-warn hover:bg-warn/15",
              )}
              title="Simular valor do pote em staging"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Setar pote
            </button>
          ) : null}

          <Badge tone={isComplete ? "ok" : "neutral"}>
            {filledEditable}/{totalEditable} pares
          </Badge>

          {!isLocked && players.length > 8 ? (
            <button
              type="button"
              onClick={() => setOnlyUnlinked((v) => !v)}
              className={cn(
                "inline-flex h-9 items-center gap-1.5 rounded-md border px-3 font-mono text-[11px] transition-colors",
                onlyUnlinked
                  ? "border-secreto/50 bg-secreto/12 text-secreto"
                  : "border-line-hi bg-surface text-soft hover:text-ink",
              )}
            >
              <Filter className="h-3.5 w-3.5" />
              {onlyUnlinked ? `Só livres (${visibleGivers.length})` : "Só livres"}
            </button>
          ) : null}

          {!isLocked ? (
            <>
              <Button variant="ghost" size="sm" onClick={handleRandomFill}>
                <Dices className="h-3.5 w-3.5" />
                Aleatório
              </Button>
              <Button variant="ghost" size="sm" onClick={handleClear}>
                <RotateCcw className="h-3.5 w-3.5" />
                Limpar
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={!isComplete || saving || (!dirty && Boolean(state.me.guessesSavedAt))}
                onClick={() => void handleSave()}
              >
                <Check className="h-3.5 w-3.5" />
                {saving
                  ? "Salvando..."
                  : state.me.guessesSavedAt && !dirty
                    ? "Salvo"
                    : "Salvar pitaco"}
              </Button>
            </>
          ) : (
            <Badge tone="warn">
              <Lock className="h-3 w-3" />
              Travado
            </Badge>
          )}
        </div>
      </div>

      {/* Barra de controle do pote (somente staging) */}
      {isStagingEnv && showStagingPotBar ? (
        <div
          className={`${cardClass} flex flex-wrap items-center justify-between gap-3 border-warn/35 bg-warn/[0.05] px-5 py-3 animate-fade-in`}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = Number(stagingPotInput.replace(",", "."));
              if (Number.isFinite(parsed) && parsed >= 0) {
                applyStagingPotReais(parsed);
              }
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <span className="font-mono text-[11px] font-semibold text-warn">
              STAGING · POTE (R$)
            </span>
            <input
              type="number"
              min={0}
              step="1"
              value={stagingPotInput}
              onChange={(e) => setStagingPotInput(e.target.value)}
              className="h-8 w-24 rounded-md border border-line-hi bg-canvas px-2.5 font-mono text-[12px] text-ink outline-none focus:border-warn"
              placeholder="100"
            />
            <Button type="submit" variant="secondary" size="sm">
              Aplicar
            </Button>
            {stagingPotOverrideCents !== null ? (
              <Button type="button" variant="ghost" size="sm" onClick={clearStagingPotOverride}>
                Usar real ({formatBrl(realPotCents)})
              </Button>
            ) : null}
          </form>

          <div className="flex flex-wrap items-center gap-1.5">
            {STAGING_POT_PRESETS_REAIS.map((val) => (
              <button
                key={val}
                type="button"
                onClick={() => applyStagingPotReais(val)}
                className={cn(
                  "rounded-md border px-2.5 py-1 font-mono text-[11px] transition-colors",
                  effectivePotCents === val * 100
                    ? "border-warn bg-warn/20 text-warn"
                    : "border-line-hi bg-surface text-soft hover:text-ink",
                )}
              >
                R$ {val}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {/* Tabuleiro de Conexões (click OU click-and-drag) */}
      <div
        className={`${cardClass} overflow-x-auto p-5 ${dragCord?.moved ? "select-none" : ""}`}
        style={{
          backgroundImage: "radial-gradient(rgb(255 255 255 / 0.055) 1px, transparent 1px)",
          backgroundSize: "16px 16px",
        }}
      >
        <div className="min-w-[600px]">
          <div className="mb-3 grid grid-cols-[220px_1fr_220px] items-center">
            <span className="type-label text-soft">Quem tirou</span>
            <span className="type-label text-center text-faint">
              {isLocked
                ? "Seus palpites salvos"
                : "Clique ou arraste e solte para conectar"}
            </span>
            <span className="type-label text-right text-soft">Quem foi tirado</span>
          </div>

          {visibleGivers.length === 0 ? (
            <div className="py-12 text-center text-[14px] text-soft">
              Todos os pares já estão ligados! Desative o filtro{" "}
              <strong className="text-ink">Só livres</strong> para revisar ou clique em{" "}
              <strong className="text-ink">Salvar pitaco</strong>.
            </div>
          ) : (
            <div
              className="relative grid grid-cols-[220px_1fr_220px]"
              style={{ height: boardHeight }}
            >
              {/* Left Column: Givers */}
              <div className="flex flex-col" style={{ gap: ROW_GAP }}>
                {visibleGivers.map((p) => {
                  const isOwn = p.id === meId;
                  const linkedTo = guesses[p.id];
                  const isSelected =
                    !isLocked && (selectedGiverId === p.id || activeDragGiverId === p.id);
                  const color = personColor(p.id);

                  return (
                    <button
                      key={p.id}
                      type="button"
                      disabled={isOwn || isLocked}
                      onPointerDown={(e) => {
                        if (isOwn || isLocked || e.button !== 0) return;
                        if ((e.target as HTMLElement).closest("[data-unlink-btn]")) return;
                        const idx = giverIdxMap.get(p.id);
                        if (idx === undefined) return;
                        e.preventDefault();
                        dragStartRef.current = { clientX: e.clientX, clientY: e.clientY };
                        setDragCord({
                          giverId: p.id,
                          x: 0,
                          y: rowCenterY(idx),
                          moved: false,
                          hoverTargetId: null,
                        });
                      }}
                      onClick={() => {
                        if (suppressClickRef.current) return;
                        setSelectedGiverId(selectedGiverId === p.id ? null : p.id);
                      }}
                      onMouseEnter={() => setHoveredGiverId(p.id)}
                      onMouseLeave={() => setHoveredGiverId(null)}
                      style={{
                        height: ROW_H,
                        borderColor: isSelected ? color : undefined,
                      }}
                      className={cn(
                        "group relative flex touch-none items-center justify-between gap-2 rounded-lg border px-3 text-left transition-all select-none",
                        isOwn
                          ? "border-secreto/30 bg-secreto/[0.06] cursor-default"
                          : isSelected
                            ? "bg-surface-hi cursor-grab active:cursor-grabbing"
                            : isLocked
                              ? "border-line bg-panel/90 cursor-default"
                              : "border-line-hi bg-panel/90 hover:bg-surface cursor-grab active:cursor-grabbing",
                      )}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar name={p.username} seed={p.id} size="sm" />
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-semibold text-ink">
                            {p.username}
                            {isOwn ? (
                              <span className="ml-1 font-mono text-[10px] text-secreto">
                                · você
                              </span>
                            ) : null}
                          </p>
                          <p className="truncate font-mono text-[10px] text-faint">
                            {linkedTo
                              ? `→ ${playerMap.get(linkedTo)?.username ?? "?"}`
                              : "sem ligação"}
                          </p>
                        </div>
                      </div>

                      {isOwn ? (
                        <Lock className="h-3.5 w-3.5 shrink-0 text-secreto" />
                      ) : linkedTo && !isLocked ? (
                        <span
                          role="button"
                          tabIndex={0}
                          data-unlink-btn="true"
                          title="Desconectar"
                          onClick={(e) => {
                            e.stopPropagation();
                            assignPair(p.id, null);
                            setSelectedGiverId(p.id);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.stopPropagation();
                              assignPair(p.id, null);
                            }
                          }}
                          className="rounded p-1 text-faint hover:bg-surface-hi hover:text-ink"
                        >
                          <Unlink className="h-3 w-3" />
                        </span>
                      ) : null}

                      {/* Pin dot on right edge */}
                      <span
                        className="absolute -right-1.5 top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-2 border-canvas"
                        style={{
                          backgroundColor: linkedTo || isSelected ? color : "#34343b",
                        }}
                      />
                    </button>
                  );
                })}
              </div>

              {/* Center SVG Bezier Cord Layer + Prize Pool Watermark */}
              <div className="relative overflow-visible" style={{ height: boardHeight }}>
                {/* Pote no centro do tabuleiro (atrás das cordas) */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none sticky top-44 flex flex-col items-center justify-center py-10 select-none"
                >
                  {isJackpotPot ? (
                    <div
                      className="hs-jackpot-aura pointer-events-none absolute h-28 w-52 rounded-full blur-2xl"
                      style={{
                        background:
                          "radial-gradient(circle, rgb(245 183 79 / 0.24) 0%, rgb(70 211 154 / 0.14) 50%, transparent 75%)",
                      }}
                    />
                  ) : null}

                  <span
                    className={cn(
                      "relative font-mono text-[10px] uppercase tracking-[0.22em]",
                      isJackpotPot ? "text-warn/70" : "text-faint/55",
                    )}
                  >
                    {isJackpotPot ? "POTE ACUMULADO" : "POTE DO BOLÃO"}
                  </span>
                  <span
                    className={cn(
                      "relative mt-1 font-mono text-[38px] font-semibold tracking-tight sm:text-[48px]",
                      isJackpotPot ? "hs-jackpot-pulse" : "text-secreto/22",
                    )}
                  >
                    <CasinoPotDisplay
                      formatted={formatBrl(effectivePotCents)}
                      animate={isJackpotPot}
                      runId={reelRunId}
                    />
                  </span>
                  <span className="relative mt-0.5 font-mono text-[10px] text-faint/55">
                    {state.paidUserIds.length}/{players.length} no bolão
                  </span>
                </div>

                <svg
                  ref={svgRef}
                  viewBox={`0 0 ${svgWidth} ${boardHeight}`}
                  style={{ height: boardHeight }}
                  className="pointer-events-none absolute inset-0 z-20 block w-full overflow-visible"
                >
                {/* Live click-and-hold dragging cord following the mouse */}
                {!isLocked && dragCord?.moved && giverIdxMap.has(dragCord.giverId) ? (
                  (() => {
                    const y1 = rowCenterY(giverIdxMap.get(dragCord.giverId)!);
                    const snappedIdx =
                      dragCord.hoverTargetId && targetIdxMap.has(dragCord.hoverTargetId)
                        ? targetIdxMap.get(dragCord.hoverTargetId)!
                        : null;
                    const endX = snappedIdx !== null ? svgWidth : dragCord.x;
                    const endY = snappedIdx !== null ? rowCenterY(snappedIdx) : dragCord.y;
                    const cOffset = Math.max(48, Math.abs(endX) * 0.42);
                    const color = personColor(dragCord.giverId);

                    return (
                      <g>
                        <path
                          d={`M 0 ${y1} C ${cOffset} ${y1}, ${endX - cOffset} ${endY}, ${endX} ${endY}`}
                          fill="none"
                          stroke={color}
                          strokeWidth="3"
                          strokeLinecap="round"
                          opacity="0.96"
                        />
                        <circle
                          cx={endX}
                          cy={endY}
                          r={snappedIdx !== null ? 6 : 5}
                          fill={color}
                          stroke="#0b0b0d"
                          strokeWidth="2"
                        />
                      </g>
                    );
                  })()
                ) : null}

                {/* Hover preview dashed wire when using click-to-select mode */}
                {!isLocked &&
                !dragCord?.moved &&
                selectedGiverId &&
                hoveredTargetId &&
                hoveredTargetId !== selectedGiverId &&
                hoveredTargetId !== myTargetId &&
                giverIdxMap.has(selectedGiverId) &&
                targetIdxMap.has(hoveredTargetId) ? (
                  (() => {
                    const y1 = rowCenterY(giverIdxMap.get(selectedGiverId)!);
                    const y2 = rowCenterY(targetIdxMap.get(hoveredTargetId)!);
                    const c1 = svgWidth * 0.38;
                    const c2 = svgWidth * 0.62;
                    return (
                      <path
                        d={`M 0 ${y1} C ${c1} ${y1}, ${c2} ${y2}, ${svgWidth} ${y2}`}
                        fill="none"
                        stroke={personColor(selectedGiverId)}
                        strokeWidth="2.2"
                        strokeDasharray="5 5"
                        opacity="0.8"
                      />
                    );
                  })()
                ) : null}

                {/* Connected colored wires */}
                {visibleGivers.map((p) => {
                  const targetId = guesses[p.id];
                  if (!targetId || !targetIdxMap.has(targetId)) return null;
                  if (dragCord?.moved && dragCord.giverId === p.id) return null;
                  const y1 = rowCenterY(giverIdxMap.get(p.id)!);
                  const y2 = rowCenterY(targetIdxMap.get(targetId)!);
                  const c1 = svgWidth * 0.37;
                  const c2 = svgWidth * 0.63;
                  const isOwn = p.id === meId;
                  const highlighted =
                    !activeFocusGiver ||
                    activeFocusGiver === p.id ||
                    hoveredTargetId === targetId ||
                    isOwn;

                  return (
                    <path
                      key={`${p.id}-${targetId}`}
                      d={`M 0 ${y1} C ${c1} ${y1}, ${c2} ${y2}, ${svgWidth} ${y2}`}
                      fill="none"
                      stroke={isOwn ? "#46d39a" : personColor(p.id)}
                      strokeWidth={activeFocusGiver === p.id ? 2.8 : 2}
                      opacity={highlighted ? 0.92 : players.length > 10 ? 0.16 : 0.28}
                    />
                  );
                })}
              </svg>
              </div>

              {/* Right Column: Targets */}
              <div className="flex flex-col" style={{ gap: ROW_GAP }}>
                {visibleTargets.map((p) => {
                  const isLockedTarget = p.id === myTargetId;
                  const incomingGiverId = Object.entries(guesses).find(
                    ([, r]) => r === p.id,
                  )?.[0];
                  const activeSourceId = activeDragGiverId ?? selectedGiverId;
                  const isDropHovered =
                    Boolean(dragCord?.moved) && dragCord?.hoverTargetId === p.id;
                  const canReceive =
                    !isLocked &&
                    !isLockedTarget &&
                    Boolean(activeSourceId) &&
                    activeSourceId !== p.id;
                  const isUsed = assignedReceivers.has(p.id);
                  const pinColor = isDropHovered && activeDragGiverId
                    ? personColor(activeDragGiverId)
                    : incomingGiverId
                      ? incomingGiverId === meId
                        ? "#46d39a"
                        : personColor(incomingGiverId)
                      : "#34343b";

                  return (
                    <button
                      key={p.id}
                      type="button"
                      data-pitaco-target-id={p.id}
                      disabled={!canReceive && !dragCord?.moved}
                      onMouseEnter={() => setHoveredTargetId(p.id)}
                      onMouseLeave={() => setHoveredTargetId(null)}
                      onClick={() => handleTargetClick(p.id)}
                      style={{
                        height: ROW_H,
                        borderColor:
                          isDropHovered && activeDragGiverId
                            ? personColor(activeDragGiverId)
                            : undefined,
                      }}
                      className={cn(
                        "relative flex items-center justify-between gap-2 rounded-lg border px-3 text-left transition-all",
                        isLockedTarget
                          ? "border-secreto/30 bg-secreto/[0.06] cursor-default"
                          : isDropHovered
                            ? "bg-surface-hi"
                            : canReceive
                              ? isUsed
                                ? "border-line bg-panel/70 opacity-70 hover:opacity-100 hover:border-ink/50"
                                : "border-line-hi bg-surface hover:border-ink hover:bg-surface-hi"
                              : "border-line bg-panel/85 opacity-85",
                      )}
                    >
                      {/* Pin dot on left edge */}
                      <span
                        className="absolute -left-1.5 top-1/2 h-3 w-3 -translate-y-1/2 rounded-full border-2 border-canvas"
                        style={{ backgroundColor: pinColor }}
                      />

                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar name={p.username} seed={p.id} size="sm" />
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-semibold text-ink">
                            {p.username}
                          </p>
                          <p className="truncate font-mono text-[10px] text-faint">
                            {isDropHovered
                              ? "solte para conectar"
                              : incomingGiverId
                                ? `de ${playerMap.get(incomingGiverId)?.username ?? "?"}`
                                : canReceive
                                  ? "clicar ou soltar aqui"
                                  : "livre"}
                          </p>
                        </div>
                      </div>

                      {isLockedTarget ? (
                        <Lock className="h-3.5 w-3.5 shrink-0 text-secreto" />
                      ) : incomingGiverId ? (
                        <Sparkles className="h-3 w-3 shrink-0 text-soft" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Footer status */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 font-mono text-[11px] text-faint">
        <span className="inline-flex items-center gap-1.5">
          <Clock className="h-3 w-3" />
          Vencedor único (100% do pote) · empate desempata por quem salvou primeiro
        </span>
        <span className={state.me.guessesSavedAt && !dirty ? "text-secreto" : "text-faint"}>
          {dirty
            ? "Alterações não salvas"
            : state.me.guessesSavedAt
              ? `Salvo em ${new Date(state.me.guessesSavedAt).toLocaleString("pt-BR")}`
              : "Preencha todos os pares para salvar"}
        </span>
      </div>
    </div>
  );
}
