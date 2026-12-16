import { type FormEvent, useCallback, useEffect, useState } from "react";
import { ArrowLeft, Clock, LogOut, RotateCcw, Shuffle, Trash2 } from "lucide-react";
import type { EventPhase, PublicParticipant } from "@/shared/types";
import { CountdownBanner } from "@/web/components/CountdownBanner";
import { api, ApiError } from "@/web/lib/api";
import { Avatar, Badge, Button, cardClass, Field, inputClass, Logo } from "@/web/components/ui";

function isoToLocalDateTimeInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function AdminPage({ onBack }: { onBack: () => void }) {
  const [authed, setAuthed] = useState(false);
  const [checking, setChecking] = useState(true);
  const [password, setPassword] = useState("");
  const [phase, setPhase] = useState<EventPhase>("open");
  const [drawnAt, setDrawnAt] = useState<string | null>(null);
  const [countdownAt, setCountdownAt] = useState<string | null>(null);
  const [countdownInput, setCountdownInput] = useState("");
  const [participants, setParticipants] = useState<PublicParticipant[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resetText, setResetText] = useState("");
  const [showReset, setShowReset] = useState(false);

  const loadOverview = useCallback(async () => {
    try {
      const data = await api.adminOverview();
      setPhase(data.phase);
      setDrawnAt(data.drawnAt);
      setCountdownAt(data.countdownAt);
      setCountdownInput(isoToLocalDateTimeInput(data.countdownAt));
      setParticipants(data.participants);
      setAuthed(true);
      setError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAuthed(false);
      } else {
        setError(err instanceof Error ? err.message : "Erro ao carregar painel.");
      }
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.adminLogin(password);
      setPassword("");
      await loadOverview();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Senha incorreta.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDraw() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.adminDraw();
      setNotice(
        `Sorteio realizado para ${res.count} participantes. Os pares permanecem ocultos aqui.`,
      );
      await loadOverview();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Erro ao sortear.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string, username: string) {
    setBusy(true);
    setError(null);
    try {
      await api.adminDeleteParticipant(id);
      setNotice(`Cadastro de ${username} removido.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Erro ao remover participante.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReset(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.adminReset(resetText.trim());
      setResetText("");
      setShowReset(false);
      setNotice("Sorteio resetado. Inscrições reabertas e cadastros mantidos.");
      await loadOverview();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Erro ao resetar.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveCountdown(e: FormEvent) {
    e.preventDefault();
    if (!countdownInput) return;
    const dt = new Date(countdownInput);
    if (!Number.isFinite(dt.getTime())) {
      setError("Data/hora inválida.");
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.adminSetCountdown(dt.toISOString());
      setCountdownAt(res.countdownAt);
      setNotice("Timer atualizado.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Erro ao salvar timer.");
    } finally {
      setBusy(false);
    }
  }

  async function handleClearCountdown() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await api.adminSetCountdown(null);
      setCountdownAt(null);
      setCountdownInput("");
      setNotice("Timer removido.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Erro ao remover timer.");
    } finally {
      setBusy(false);
    }
  }

  async function handleLogout() {
    await api.adminLogout();
    setAuthed(false);
  }

  if (checking) {
    return (
      <div className="flex min-h-dvh items-center justify-center text-soft">
        Carregando painel...
      </div>
    );
  }

  if (!authed) {
    return (
      <div className="grain flex min-h-dvh flex-col items-center justify-center px-4 py-12">
        <div className="w-full max-w-md space-y-6 animate-fade-in">
          <div className="flex flex-col items-center text-center">
            <Logo size="lg" />
            <p className="mt-2 font-mono text-[12px] uppercase tracking-wider text-soft">
              Painel Admin (sem spoilers)
            </p>
          </div>
          <form onSubmit={handleLogin} className={`${cardClass} space-y-4 p-6`}>
            <Field label="Senha de admin" error={error ?? undefined}>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="ADMIN_PASSWORD"
                autoFocus
                required
                className={inputClass}
              />
            </Field>
            <Button type="submit" variant="primary" size="lg" className="w-full" disabled={busy}>
              {busy ? "Entrando..." : "Acessar admin"}
            </Button>
            <Button variant="ghost" size="sm" className="w-full" onClick={onBack}>
              <ArrowLeft className="h-3.5 w-3.5" />
              Voltar para o site
            </Button>
          </form>
        </div>
      </div>
    );
  }

  const submittedCount = participants.filter((p) => p.hasSubmittedProfile).length;

  return (
    <div className="min-h-dvh px-4 py-8">
      <div className="mx-auto max-w-3xl space-y-6 animate-fade-in">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
          <div className="flex items-center gap-3">
            <Logo size="md" />
            <Badge>ADMIN</Badge>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={onBack}>
              <ArrowLeft className="h-3.5 w-3.5" />
              Site
            </Button>
            <Button variant="secondary" size="sm" onClick={() => void handleLogout()}>
              <LogOut className="h-3.5 w-3.5" />
              Sair
            </Button>
          </div>
        </header>

        {error ? (
          <div className="rounded-md border border-danger/30 bg-danger/10 px-4 py-3 text-[13px] text-danger">
            {error}
          </div>
        ) : null}

        {notice ? (
          <div className="rounded-md border border-ok/30 bg-ok/10 px-4 py-3 text-[13px] text-ok">
            {notice}
          </div>
        ) : null}

        <div className={`${cardClass} flex flex-wrap items-center justify-between gap-4 p-6`}>
          <div className="space-y-1">
            <p className="type-label text-soft">Status do evento</p>
            <div className="flex items-center gap-2.5">
              <h1 className="type-heading-sm text-ink">
                {phase === "open" ? "Inscrições abertas" : "Sorteio realizado"}
              </h1>
              <Badge tone={phase === "drawn" ? "ok" : "warn"}>
                {phase === "open" ? "Fase 1" : "Fase 2"}
              </Badge>
            </div>
            <p className="text-[13px] text-soft">
              {participants.length} participantes cadastrados
              {phase === "drawn"
                ? ` · ${submittedCount}/${participants.length} enviaram o endereço`
                : ""}
              {drawnAt ? ` · sorteado em ${new Date(drawnAt).toLocaleString("pt-BR")}` : ""}
            </p>
          </div>

          {phase === "open" ? (
            <Button
              variant="primary"
              size="lg"
              disabled={busy || participants.length < 2}
              onClick={() => void handleDraw()}
            >
              <Shuffle className="h-4 w-4" />
              Realizar sorteio
            </Button>
          ) : (
            <Button variant="danger" size="sm" onClick={() => setShowReset((v) => !v)}>
              <RotateCcw className="h-3.5 w-3.5" />
              Resetar sorteio
            </Button>
          )}
        </div>

        {showReset && phase === "drawn" ? (
          <form onSubmit={handleReset} className={`${cardClass} space-y-3 border-danger/30 p-5`}>
            <p className="text-[13px] text-soft">
              Resetar apaga os pares sorteados, os endereços criptografados e as mensagens do chat,
              mantendo as contas cadastradas e reabrindo a fase de inscrições. Digite{" "}
              <span className="font-mono text-ink">RESETAR</span> para confirmar.
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                value={resetText}
                onChange={(e) => setResetText(e.target.value)}
                placeholder="RESETAR"
                className={`${inputClass} font-mono`}
              />
              <Button
                type="submit"
                variant="danger"
                disabled={busy || resetText.trim() !== "RESETAR"}
              >
                Confirmar reset
              </Button>
            </div>
          </form>
        ) : null}

        <form onSubmit={handleSaveCountdown} className={`${cardClass} space-y-4 p-6`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 type-label text-soft">
              <Clock className="h-3.5 w-3.5 text-secreto" />
              Timer até o amigo secreto (enfeite)
            </span>
            {countdownAt ? <Badge tone="ok">Ativo</Badge> : <Badge>Desativado</Badge>}
          </div>

          <p className="text-[13px] text-soft">
            Mostra a contagem regressiva para os participantes. Nada acontece automaticamente
            quando o tempo zera; o sorteio só roda quando você clicar no botão acima.
          </p>

          <div className="flex flex-wrap items-end gap-2.5">
            <div className="min-w-[230px] flex-1">
              <Field label="Data e hora alvo (seu fuso local)">
                <input
                  type="datetime-local"
                  value={countdownInput}
                  onChange={(e) => setCountdownInput(e.target.value)}
                  className={`${inputClass} font-mono text-[13px]`}
                />
              </Field>
            </div>
            <Button type="submit" variant="secondary" disabled={busy || !countdownInput}>
              Salvar timer
            </Button>
            {countdownAt ? (
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => void handleClearCountdown()}
              >
                Remover
              </Button>
            ) : null}
          </div>

          {countdownAt ? (
            <CountdownBanner countdownAt={countdownAt} phase={phase} compact />
          ) : null}
        </form>

        <div className={`${cardClass} overflow-hidden`}>
          <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
            <p className="type-label text-soft">Participantes (pares e endereços ocultos)</p>
            <span className="font-mono text-[11px] text-soft">{participants.length} total</span>
          </div>

          {participants.length === 0 ? (
            <p className="p-6 text-center text-[14px] text-soft">
              Nenhum participante cadastrado ainda.
            </p>
          ) : (
            <ul className="divide-y divide-line">
              {participants.map((p) => (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                >
                  <div className="flex items-center gap-3">
                    <Avatar name={p.username} seed={p.id} size="sm" />
                    <div>
                      <p className="text-[14px] font-semibold text-ink">{p.username}</p>
                      <p className="font-mono text-[11px] text-soft">
                        {p.keyMode === "byok" ? "Chave própria" : "Chave automática"} ·{" "}
                        {p.publicKeyFingerprint}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {phase === "drawn" ? (
                      <Badge tone={p.hasSubmittedProfile ? "ok" : "warn"}>
                        {p.hasSubmittedProfile ? "Endereço enviado" : "Pendente"}
                      </Badge>
                    ) : (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => void handleDelete(p.id, p.username)}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-danger" />
                        Remover
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
