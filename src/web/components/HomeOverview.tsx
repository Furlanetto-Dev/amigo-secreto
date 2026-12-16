import { useState } from "react";
import { CheckCircle2, Download, Gift, PackageCheck, Send, Users } from "lucide-react";
import type { GiftSentStatus, MeResponse } from "@/shared/types";
import { CountdownBanner } from "@/web/components/CountdownBanner";
import { Avatar, Badge, Button, cardClass, cn } from "@/web/components/ui";
import { api, ApiError } from "@/web/lib/api";

const SENT_STATUS_OPTIONS: Array<{ value: GiftSentStatus; label: string }> = [
  { value: "none", label: "Ainda não comecei" },
  { value: "choosing", label: "Escolhendo presente" },
  { value: "bought", label: "Presente comprado" },
  { value: "sent", label: "Presente enviado" },
];

function sentStatusLabel(status: GiftSentStatus): string | null {
  switch (status) {
    case "choosing":
      return "Escolhendo";
    case "bought":
      return "Comprado";
    case "sent":
      return "Presente enviado";
    default:
      return null;
  }
}

export function HomeOverview({
  me,
  canDownloadBackup,
  onDownloadBackup,
  onStatusUpdated,
  onGoToTab,
}: {
  me: MeResponse;
  canDownloadBackup: boolean;
  onDownloadBackup: () => void;
  onStatusUpdated: () => void;
  onGoToTab?: (tab: "target" | "shipping" | "chat") => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function updateStatus(patch: {
    giftSentStatus?: GiftSentStatus;
    giftReceived?: boolean;
  }) {
    setSaving(true);
    setError(null);
    try {
      await api.updateGiftStatus(patch);
      onStatusUpdated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Erro ao atualizar status.");
    } finally {
      setSaving(false);
    }
  }

  const submittedCount = me.participants.filter((p) => p.hasSubmittedProfile).length;
  const sentCount = me.participants.filter((p) => p.giftSentStatus === "sent").length;
  const receivedCount = me.participants.filter((p) => p.giftReceived).length;

  return (
    <div className="space-y-6 animate-fade-in">
      <CountdownBanner countdownAt={me.countdownAt} phase={me.phase} />

      {me.phase === "open" ? (
        <div className={`${cardClass} space-y-4 p-6`}>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5">
              <Badge tone="warn">Fase 1 · Aguardando sorteio</Badge>
              <h1 className="type-heading text-ink">Sua chave está pronta</h1>
              <p className="max-w-xl text-[14px] text-soft">
                Assim que todo mundo criar conta e o sorteio rodar, você vai revelar quem tirou,
                preencher seu endereço criptografado e acompanhar o status dos presentes aqui.
              </p>
            </div>
            {canDownloadBackup ? (
              <Button variant="secondary" size="sm" onClick={onDownloadBackup}>
                <Download className="h-3.5 w-3.5" />
                Backup da chave (.pem)
              </Button>
            ) : null}
          </div>

          <div className="rounded-lg border border-line bg-surface/60 px-4 py-3 font-mono text-[12px] text-soft">
            Sua chave pública ({me.user.keyMode === "byok" ? "própria" : "automática"}):{" "}
            <span className="text-ink">{me.user.publicKeyFingerprint}</span>
          </div>
        </div>
      ) : (
        <div className={`${cardClass} space-y-5 p-6`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Gift className="h-4 w-4 text-secreto" />
                <span className="type-label text-soft">Meu status no amigo secreto</span>
              </div>
              <h1 className="type-heading-sm text-ink">Atualize como está o seu presente</h1>
              <p className="text-[13px] text-soft">
                Esse status aparece para todo o grupo no mural abaixo, sem revelar quem tirou quem.
              </p>
            </div>

            {onGoToTab ? (
              <div className="flex flex-wrap gap-2">
                {!me.user.hasSubmittedProfile ? (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => onGoToTab("shipping")}
                  >
                    Preencher meu endereço
                  </Button>
                ) : null}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => onGoToTab("target")}
                >
                  Ver quem eu tirei
                </Button>
              </div>
            ) : null}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2.5 rounded-lg border border-line bg-surface/60 p-4">
              <span className="inline-flex items-center gap-1.5 type-label text-soft">
                <Send className="h-3 w-3" />
                Presente que estou enviando
              </span>
              <div className="grid grid-cols-2 gap-2">
                {SENT_STATUS_OPTIONS.map((opt) => {
                  const active = me.user.giftSentStatus === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={saving}
                      onClick={() => void updateStatus({ giftSentStatus: opt.value })}
                      className={cn(
                        "rounded-md border px-3 py-2 text-left text-[13px] font-medium transition-colors duration-150",
                        active
                          ? "border-accent bg-accent text-on-accent"
                          : "border-line-hi bg-panel text-soft hover:bg-surface-hi hover:text-ink",
                      )}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col justify-between space-y-3 rounded-lg border border-line bg-surface/60 p-4">
              <div className="space-y-1">
                <span className="inline-flex items-center gap-1.5 type-label text-soft">
                  <PackageCheck className="h-3 w-3" />
                  Presente que eu vou receber
                </span>
                <p className="text-[13px] text-soft">
                  Marque quando o pacote do seu amigo secreto chegar aí.
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => void updateStatus({ giftReceived: !me.user.giftReceived })}
                className={cn(
                  "flex h-11 w-full items-center justify-center gap-2 rounded-md border text-[14px] font-semibold transition-colors duration-150",
                  me.user.giftReceived
                    ? "border-ok/40 bg-ok/15 text-ok hover:bg-ok/20"
                    : "border-line-hi bg-panel text-ink hover:bg-surface-hi",
                )}
              >
                <CheckCircle2 className="h-4 w-4" />
                {me.user.giftReceived
                  ? "Presente recebido (clique para desfazer)"
                  : "Marcar presente como recebido"}
              </button>
            </div>
          </div>

          {error ? (
            <div className="rounded-md border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-[13px] text-danger">
              {error}
            </div>
          ) : null}
        </div>
      )}

      <div className={`${cardClass} overflow-hidden`}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5">
          <span className="inline-flex items-center gap-2 type-label text-soft">
            <Users className="h-3.5 w-3.5" />
            {me.phase === "open" ? "Participantes cadastrados" : "Mural do grupo"}
          </span>
          <span className="font-mono text-[11px] text-soft">
            {me.phase === "open"
              ? `${me.participants.length} ${me.participants.length === 1 ? "pessoa" : "pessoas"}`
              : `${submittedCount}/${me.participants.length} endereços · ${sentCount} enviados · ${receivedCount} recebidos`}
          </span>
        </div>

        <ul className="divide-y divide-line">
          {me.participants.map((p) => {
            const sentLabel = sentStatusLabel(p.giftSentStatus);
            return (
              <li
                key={p.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
              >
                <div className="flex items-center gap-3">
                  <Avatar name={p.username} seed={p.id} size="sm" />
                  <span className="text-[14px] font-semibold text-ink">
                    {p.username}
                    {p.id === me.user.id ? (
                      <span className="ml-2 font-mono text-[11px] font-normal text-soft">
                        (você)
                      </span>
                    ) : null}
                  </span>
                </div>

                {me.phase === "open" ? (
                  <span className="font-mono text-[11px] text-soft">
                    {p.publicKeyFingerprint}
                  </span>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={p.hasSubmittedProfile ? "neutral" : "warn"}>
                      {p.hasSubmittedProfile ? "Endereço OK" : "Sem endereço"}
                    </Badge>
                    {sentLabel ? (
                      <Badge tone={p.giftSentStatus === "sent" ? "ok" : "neutral"}>
                        {sentLabel}
                      </Badge>
                    ) : null}
                    {p.giftReceived ? <Badge tone="ok">Recebido</Badge> : null}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
