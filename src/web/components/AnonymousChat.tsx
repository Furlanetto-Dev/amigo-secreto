import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, MessageSquare, Send } from "lucide-react";
import type { ChatChannel, ChatMessageDto } from "@/shared/types";
import { api, ApiError } from "@/web/lib/api";
import { Button, cardClass, cn, inputClass, Segmented } from "@/web/components/ui";

export function AnonymousChat({ targetUsername }: { targetUsername: string }) {
  const [channel, setChannel] = useState<ChatChannel>("target");
  const [messages, setMessages] = useState<ChatMessageDto[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const loadMessages = useCallback(async (ch: ChatChannel, silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api.getChat(ch);
      setMessages(res.messages);
      setError(null);
    } catch (err) {
      if (!silent) {
        setError(err instanceof ApiError ? err.message : "Erro ao carregar chat.");
      }
    } finally {
      if (!silent) setLoading(false);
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

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await api.sendChatMessage(channel, text);
      setMessages((prev) => [...prev, res.message]);
      setDraft("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Erro ao enviar mensagem.");
    } finally {
      setSending(false);
    }
  }

  const counterpartyLabel = channel === "target" ? targetUsername : "Quem te tirou";

  return (
    <div className="space-y-4 animate-fade-in">
      <div
        role="note"
        className="flex items-start gap-3 rounded-xl border border-warn/35 bg-warn/10 px-4 py-3 text-[13px] text-warn"
      >
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <p>
          <strong className="font-semibold text-ink">Cuidado com o jeito de escrever:</strong>{" "}
          evite gírias, bordões, emojis ou vícios de digitação que entreguem quem você é. A outra
          pessoa pode reconhecer você pelo estilo das mensagens.
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented
          value={channel}
          onChange={(next) => {
            setChannel(next);
            setMessages([]);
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

      <div className={`${cardClass} flex h-[500px] flex-col overflow-hidden`}>
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-soft" />
            <span className="text-[14px] font-semibold text-ink">{counterpartyLabel}</span>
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
          <div className="border-t border-danger/30 bg-danger/10 px-4 py-2 text-[12px] text-danger">
            {error}
          </div>
        ) : null}

        <form onSubmit={handleSend} className="flex gap-2 border-t border-line p-3.5">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={`Escrever para ${counterpartyLabel}...`}
            maxLength={2000}
            className={inputClass}
          />
          <Button type="submit" variant="primary" disabled={sending || !draft.trim()}>
            <Send className="h-4 w-4" />
            Enviar
          </Button>
        </form>
      </div>
    </div>
  );
}
