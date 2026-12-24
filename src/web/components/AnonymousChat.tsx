import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Loader2, MessageSquare, Send, ShieldCheck, Sparkles, X } from "lucide-react";
import type { ChatChannel, ChatMessageDto, ChatRiskLevel } from "@/shared/types";
import { api, ApiError } from "@/web/lib/api";
import {
  loadChatDraft,
  loadChatPreview,
  loadLastChatChannel,
  saveChatDraft,
  saveChatPreview,
  saveLastChatChannel,
  type StoredChatPreview,
} from "@/web/lib/chatDrafts";
import {
  Badge,
  Button,
  cardClass,
  cn,
  inputClass,
  Segmented,
  textareaClass,
} from "@/web/components/ui";

const RISK_META: Record<ChatRiskLevel, { label: string; tone: "ok" | "warn" | "danger" }> = {
  low: { label: "Já estava neutro", tone: "ok" },
  medium: { label: "Estilo neutralizado", tone: "warn" },
  high: { label: "Pista pessoal removida", tone: "danger" },
};

export function AnonymousChat({
  userId,
  targetUsername,
}: {
  userId: string;
  targetUsername: string;
}) {
  const [channel, setChannel] = useState<ChatChannel>(() => loadLastChatChannel(userId));
  const [messages, setMessages] = useState<ChatMessageDto[]>([]);
  // Guarda se a IA está ativa no canal "target" (null enquanto ainda não carregou uma vez; nunca sobrescrito pelo canal "santa")
  const [targetAnonymizerEnabled, setTargetAnonymizerEnabled] = useState<boolean | null>(null);
  const [draft, setDraft] = useState(() => loadChatDraft(userId, loadLastChatChannel(userId)));
  const [loading, setLoading] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [sending, setSending] = useState(false);
  const [preview, setPreview] = useState<StoredChatPreview | null>(() =>
    loadLastChatChannel(userId) === "target" ? loadChatPreview(userId) : null,
  );
  const [confirmOriginal, setConfirmOriginal] = useState(false);
  const [analyzeFailedDraft, setAnalyzeFailedDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const loadSeqRef = useRef(0);

  const updateDraft = useCallback(
    (nextValue: string) => {
      setDraft(nextValue);
      saveChatDraft(userId, channel, nextValue);
    },
    [channel, userId],
  );

  const updatePreview = useCallback(
    (
      next:
        | StoredChatPreview
        | null
        | ((curr: StoredChatPreview | null) => StoredChatPreview | null),
    ) => {
      setPreview((curr) => {
        const resolved = typeof next === "function" ? next(curr) : next;
        saveChatPreview(userId, resolved);
        return resolved;
      });
    },
    [userId],
  );

  const loadMessages = useCallback(async (ch: ChatChannel, silent = false) => {
    const seq = ++loadSeqRef.current;
    if (!silent) setLoading(true);
    try {
      const res = await api.getChat(ch);
      if (seq !== loadSeqRef.current) return;
      setMessages(res.messages);
      if (ch === "target") {
        setTargetAnonymizerEnabled(Boolean(res.anonymizerEnabled));
      }
      setError(null);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      if (!silent) {
        setError(err instanceof ApiError ? err.message : "Erro ao carregar chat.");
      }
    } finally {
      if (!silent && seq === loadSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMessages(channel, false);
    const timer = setInterval(() => {
      void loadMessages(channel, true);
    }, 4000);
    return () => clearInterval(timer);
  }, [channel, loadMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, channel]);

  const sendMessageText = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || sending) return;
      setSending(true);
      setError(null);
      try {
        const res = await api.sendChatMessage(channel, trimmed);
        setMessages((prev) => [...prev, res.message]);
        updateDraft("");
        if (channel === "target") {
          updatePreview(null);
        }
        setConfirmOriginal(false);
        setAnalyzeFailedDraft(null);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "Erro ao enviar mensagem.");
      } finally {
        setSending(false);
      }
    },
    [channel, sending, updateDraft, updatePreview],
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || sending || analyzing) return;

    if (channel === "target" && targetAnonymizerEnabled === true) {
      setAnalyzing(true);
      setError(null);
      setConfirmOriginal(false);
      setAnalyzeFailedDraft(null);
      try {
        const res = await api.anonymizeTargetChatMessage(text);
        updatePreview({
          original: res.original,
          rewritten: res.rewritten,
          edited: res.rewritten,
          riskLevel: res.riskLevel,
          warnings: res.warnings,
        });
      } catch (err) {
        setAnalyzeFailedDraft(text);
        setError(
          err instanceof ApiError
            ? err.message
            : "Não foi possível analisar com a IA agora. Você pode enviar a original.",
        );
      } finally {
        setAnalyzing(false);
      }
      return;
    }

    await sendMessageText(text);
  }

  const counterpartyLabel = channel === "target" ? targetUsername : "Quem te tirou";
  const aiActiveHere = channel === "target" && targetAnonymizerEnabled === true;

  return (
    <div className="space-y-4 animate-fade-in">
      {channel === "target" ? (
        targetAnonymizerEnabled === false ? (
          <div
            role="note"
            className="flex items-start gap-3 rounded-xl border border-warn/35 bg-warn/10 px-4 py-3 text-[13px] text-warn"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <p>
              <strong className="font-semibold text-ink">Cuidado com o jeito de escrever:</strong>{" "}
              evite gírias, bordões, emojis ou vícios de digitação que entreguem quem você é. A
              outra pessoa pode reconhecer você pelo estilo das mensagens.
            </p>
          </div>
        ) : (
          <div
            role="note"
            className="flex items-start gap-3 rounded-xl border border-ok/30 bg-ok/10 px-4 py-3 text-[13px] text-soft"
          >
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-ok" />
            <p>
              <strong className="font-semibold text-ink">Anonimizador por IA ativo:</strong> antes
              de enviar para <strong className="text-ink">{targetUsername}</strong>, a IA mostra um
              antes e depois neutralizando gírias, emojis, vícios de escrita e pistas pessoais para
              você revisar e confirmar.
            </p>
          </div>
        )
      ) : (
        <div
          role="note"
          className="flex items-start gap-3 rounded-xl border border-line-hi bg-surface px-4 py-3 text-[13px] text-soft"
        >
          <MessageSquare className="mt-0.5 h-4 w-4 shrink-0 text-soft" />
          <p>
            Neste canal, <strong className="font-semibold text-ink">quem te tirou já sabe quem você é</strong>{" "}
            — apenas a identidade dessa pessoa permanece oculta. Você pode escrever normalmente.
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={channel}
          onChange={(next) => {
            setChannel(next);
            saveLastChatChannel(userId, next);
            setMessages([]);
            setDraft(loadChatDraft(userId, next));
            setPreview(next === "target" ? loadChatPreview(userId) : null);
            setConfirmOriginal(false);
            setAnalyzeFailedDraft(null);
            setError(null);
          }}
          options={[
            { value: "target", label: `Falar com ${targetUsername}` },
            { value: "santa", label: "Quem me tirou" },
          ]}
        />
        <p className="text-[12px] text-soft">
          {channel === "target"
            ? `${targetUsername} vê suas mensagens como "Quem te tirou".`
            : "A identidade de quem tirou você permanece oculta."}
        </p>
      </div>

      <div className={`${cardClass} flex h-[540px] flex-col overflow-hidden`}>
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-soft" />
            <span className="text-[14px] font-semibold text-ink">{counterpartyLabel}</span>
            {aiActiveHere ? (
              <Badge tone="ok">
                <Sparkles className="h-3 w-3" />
                IA ativa
              </Badge>
            ) : null}
          </div>
          <span className="font-mono text-[11px] text-soft">Atualiza automaticamente</span>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {loading ? (
            <p className="text-center text-[13px] text-soft">Carregando mensagens...</p>
          ) : messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center text-[13px] text-soft">
              <p>Nenhuma mensagem ainda.</p>
              <p className="mt-1 text-faint">
                {channel === "target"
                  ? `Mande uma pergunta anônima para ${targetUsername}.`
                  : "Quando quem te tirou mandar mensagem, ela aparece aqui."}
              </p>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={cn("flex flex-col", msg.isMine ? "items-end" : "items-start")}
              >
                <span className="mb-1 px-1 font-mono text-[10px] uppercase tracking-wider text-soft">
                  {msg.isMine ? "Você" : counterpartyLabel}
                </span>
                <div
                  className={cn(
                    "max-w-[82%] rounded-xl px-3.5 py-2.5 text-[14px] whitespace-pre-wrap break-words",
                    msg.isMine
                      ? "bg-accent text-on-accent"
                      : "border border-line-hi bg-surface text-ink",
                  )}
                >
                  {msg.body}
                </div>
                <span className="mt-1 px-1 font-mono text-[10px] text-faint">
                  {new Date(msg.createdAt).toLocaleTimeString("pt-BR", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>
            ))
          )}
          <div ref={bottomRef} />
        </div>

        {error ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-danger/30 bg-danger/10 px-4 py-2.5 text-[12px] text-danger">
            <span>{error}</span>
            {analyzeFailedDraft ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={sending}
                onClick={() => void sendMessageText(analyzeFailedDraft)}
              >
                <Send className="h-3.5 w-3.5" />
                Enviar original mesmo assim
              </Button>
            ) : null}
          </div>
        ) : null}

        {preview ? (
          <div className="space-y-3 border-t border-line-hi bg-surface/90 p-4 animate-fade-in">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Sparkles className="h-4 w-4 text-ink" />
                <span className="text-[13px] font-semibold text-ink">
                  Prévia anonimizada pela IA
                </span>
                <Badge tone={RISK_META[preview.riskLevel].tone}>
                  {RISK_META[preview.riskLevel].label}
                </Badge>
              </div>
              <button
                type="button"
                onClick={() => {
                  updatePreview(null);
                  setConfirmOriginal(false);
                }}
                disabled={sending}
                aria-label="Fechar prévia"
                className="rounded-md p-1 text-soft hover:bg-surface-hi hover:text-ink disabled:opacity-45"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {preview.warnings.length > 0 ? (
              <ul className="list-disc space-y-0.5 pl-5 text-[12px] text-soft">
                {preview.warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <div
                className={cn(
                  "space-y-1.5 rounded-lg border p-3 transition-colors duration-150",
                  confirmOriginal
                    ? "border-warn/55 bg-warn/10"
                    : "border-line bg-panel/70",
                )}
              >
                <span
                  className={cn(
                    "font-mono text-[10px] uppercase tracking-wider",
                    confirmOriginal ? "text-warn" : "text-soft",
                  )}
                >
                  Antes (sua mensagem)
                </span>
                <p
                  className={cn(
                    "whitespace-pre-wrap break-words text-[13px]",
                    confirmOriginal ? "text-ink" : "text-soft",
                  )}
                >
                  {preview.original}
                </p>
              </div>

              <div className="space-y-1.5 rounded-lg border border-ok/35 bg-ok/5 p-3">
                <label
                  htmlFor="anonymized-preview-textarea"
                  className="block font-mono text-[10px] uppercase tracking-wider text-ok"
                >
                  Depois (anonimizada pela IA)
                </label>
                <textarea
                  id="anonymized-preview-textarea"
                  rows={3}
                  value={preview.edited}
                  onChange={(e) =>
                    updatePreview((curr) => (curr ? { ...curr, edited: e.target.value } : null))
                  }
                  maxLength={2000}
                  disabled={sending}
                  className={`${textareaClass} bg-surface/90 text-[13px]`}
                />
              </div>
            </div>

            {confirmOriginal ? (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <p className="flex items-center gap-1.5 text-[12px] text-warn">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Enviar o texto <strong className="text-ink">Antes</strong> sem anonimização
                    para {targetUsername}?
                  </span>
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={sending}
                    onClick={() => setConfirmOriginal(false)}
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    disabled={sending}
                    onClick={() => void sendMessageText(preview.original)}
                  >
                    <Send className="h-3.5 w-3.5" />
                    {sending ? "Enviando..." : "Enviar mesmo assim"}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={sending}
                  onClick={() => {
                    updatePreview(null);
                    setConfirmOriginal(false);
                  }}
                >
                  Voltar e editar
                </Button>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={sending}
                    onClick={() => setConfirmOriginal(true)}
                  >
                    Enviar original
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={sending || !preview.edited.trim()}
                    onClick={() => void sendMessageText(preview.edited)}
                  >
                    <Send className="h-3.5 w-3.5" />
                    {sending ? "Enviando..." : "Enviar anonimizada"}
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex flex-wrap gap-2 border-t border-line p-3.5 sm:flex-nowrap">
            <input
              type="text"
              value={draft}
              onChange={(e) => {
                updateDraft(e.target.value);
                if (analyzeFailedDraft) setAnalyzeFailedDraft(null);
              }}
              placeholder={
                aiActiveHere
                  ? `Escreva para ${targetUsername} (a IA revisa antes de enviar)...`
                  : `Escrever para ${counterpartyLabel}...`
              }
              maxLength={2000}
              disabled={analyzing || sending}
              className={inputClass}
            />
            {aiActiveHere ? (
              <Button
                type="submit"
                variant="primary"
                disabled={analyzing || sending || !draft.trim()}
                className="shrink-0"
              >
                {analyzing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Analisando...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    Revisar com IA
                  </>
                )}
              </Button>
            ) : (
              <Button type="submit" variant="primary" disabled={sending || !draft.trim()}>
                <Send className="h-4 w-4" />
                Enviar
              </Button>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
