import { type CSSProperties, type FormEvent, useEffect, useRef, useState } from "react";
import { Check, Copy, KeyRound, LockOpen, RotateCcw, Sparkles, Terminal, Upload } from "lucide-react";
import { PERSON_COLORS, personColor } from "@/shared/colors";
import {
  buildOfflineDecryptSnippet,
  decryptEnvelope,
  deriveClientSecrets,
  exportKeyWrapKeyBase64,
  importKeyWrapKeyBase64,
  unwrapPrivateKeyPem,
} from "@/shared/crypto";
import type { MeResponse, ShippingProfilePayload } from "@/shared/types";
import { loadSessionWrapKey, saveSessionWrapKey } from "@/web/lib/api";
import {
  Avatar,
  Badge,
  Button,
  cardClass,
  Field,
  inputClass,
  textareaClass,
} from "@/web/components/ui";

function formatCepDisplay(cep: string): string {
  const d = cep.replace(/\D/g, "");
  return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : cep;
}

const BURST_PARTICLES = Array.from({ length: 18 }, (_, i) => {
  const angle = (i / 18) * Math.PI * 2;
  const radius = 84 + (i % 3) * 28;
  return {
    id: i,
    tx: `${Math.round(Math.cos(angle) * radius)}px`,
    ty: `${Math.round(Math.sin(angle) * radius)}px`,
    rot: `${(i * 47) % 360}deg`,
    color: PERSON_COLORS[i % PERSON_COLORS.length]!,
    delay: `${(i % 4) * 35}ms`,
  };
});

function revealStorageKey(userId: string, drawnAt: string | null): string {
  return `hs_revealed:${userId}:${drawnAt ?? "v1"}`;
}

function hasAlreadyRevealed(userId: string, drawnAt: string | null): boolean {
  try {
    return localStorage.getItem(revealStorageKey(userId, drawnAt)) === "1";
  } catch {
    return false;
  }
}

function markRevealed(userId: string, drawnAt: string | null): void {
  try {
    localStorage.setItem(revealStorageKey(userId, drawnAt), "1");
  } catch {
    // ignora
  }
}

export function TargetView({
  me,
  onKeyUnlocked,
}: {
  me: MeResponse;
  onKeyUnlocked?: () => void;
}) {
  const target = me.target;
  const [stage, setStage] = useState<"sealed" | "rolling" | "revealed">(() =>
    hasAlreadyRevealed(me.user.id, me.drawnAt) ? "revealed" : "sealed",
  );
  const [rollingCandidate, setRollingCandidate] = useState<{ id: string; username: string } | null>(
    null,
  );
  const [rollStep, setRollStep] = useState(0);
  const [justRevealed, setJustRevealed] = useState(false);
  const timersRef = useRef<number[]>([]);

  const [decrypted, setDecrypted] = useState<ShippingProfilePayload | null>(null);
  const [decryptError, setDecryptError] = useState<string | null>(null);
  const [unlockPassword, setUnlockPassword] = useState("");
  const [unlocking, setUnlocking] = useState(false);

  const [byokPrivateKey, setByokPrivateKey] = useState("");
  const [showOffline, setShowOffline] = useState(false);
  const [copiedAddr, setCopiedAddr] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  useEffect(() => {
    return () => {
      for (const t of timersRef.current) window.clearTimeout(t);
      timersRef.current = [];
    };
  }, []);

  function startRevealAnimation() {
    if (!target) return;
    for (const t of timersRef.current) window.clearTimeout(t);
    timersRef.current = [];

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion) {
      markRevealed(me.user.id, me.drawnAt);
      setStage("revealed");
      setJustRevealed(false);
      return;
    }

    const others = me.participants
      .filter((p) => p.id !== me.user.id)
      .map((p) => ({ id: p.id, username: p.username }));
    const pool = others.length > 0 ? others : [{ id: target.id, username: target.username }];

    // Passos com desaceleracao suave (~2.4s no total)
    const delays = [
      55, 55, 60, 65, 70, 75, 85, 95, 110, 125, 145, 170, 200, 240, 290, 360, 440,
    ];

    setStage("rolling");
    setJustRevealed(false);

    let elapsed = 0;
    delays.forEach((delay, idx) => {
      elapsed += delay;
      const timerId = window.setTimeout(() => {
        const isLast = idx === delays.length - 1;
        if (isLast) {
          setRollingCandidate({ id: target.id, username: target.username });
          setRollStep((s) => s + 1);
          const finishTimer = window.setTimeout(() => {
            markRevealed(me.user.id, me.drawnAt);
            setStage("revealed");
            setJustRevealed(true);
          }, 260);
          timersRef.current.push(finishTimer);
          return;
        }
        // Evita mostrar o alvo imediatamente antes do ultimo passo quando ha outros participantes
        let pick = pool[idx % pool.length]!;
        if (pool.length > 1 && idx >= delays.length - 3 && pick.id === target.id) {
          pick = pool[(idx + 1) % pool.length]!;
        }
        setRollingCandidate(pick);
        setRollStep((s) => s + 1);
      }, elapsed);
      timersRef.current.push(timerId);
    });
  }

  const keyMismatch = Boolean(
    target?.encryptedProfile &&
      target.encryptedProfile.recipientFingerprint !== me.user.publicKeyFingerprint,
  );

  useEffect(() => {
    let cancelled = false;
    async function tryAutoDecrypt() {
      if (
        !target?.encryptedProfile ||
        keyMismatch ||
        me.user.keyMode !== "managed" ||
        !me.user.encryptedPrivateKey
      ) {
        return;
      }
      const wrapKeyB64 = loadSessionWrapKey();
      if (!wrapKeyB64) return;
      try {
        const wrapKey = await importKeyWrapKeyBase64(wrapKeyB64);
        const privateKeyPem = await unwrapPrivateKeyPem(me.user.encryptedPrivateKey, wrapKey);
        const data = await decryptEnvelope<ShippingProfilePayload>(
          target.encryptedProfile,
          privateKeyPem,
        );
        if (!cancelled) {
          setDecrypted(data);
          setDecryptError(null);
        }
      } catch {
        if (!cancelled) {
          setDecryptError("Não foi possível destrancar automaticamente. Digite sua senha abaixo.");
        }
      }
    }
    void tryAutoDecrypt();
    return () => {
      cancelled = true;
    };
  }, [keyMismatch, me.user.encryptedPrivateKey, me.user.keyMode, target?.encryptedProfile]);

  async function handleUnlockWithPassword(e: FormEvent) {
    e.preventDefault();
    if (!target?.encryptedProfile || !me.user.encryptedPrivateKey) return;
    setUnlocking(true);
    setDecryptError(null);
    try {
      const secrets = await deriveClientSecrets(unlockPassword, "unused", me.user.keyWrapSalt);
      const privateKeyPem = await unwrapPrivateKeyPem(
        me.user.encryptedPrivateKey,
        secrets.keyWrapKey,
      );
      const data = await decryptEnvelope<ShippingProfilePayload>(
        target.encryptedProfile,
        privateKeyPem,
      );
      const b64 = await exportKeyWrapKeyBase64(secrets.keyWrapKey);
      saveSessionWrapKey(b64);
      setDecrypted(data);
      setUnlockPassword("");
      onKeyUnlocked?.();
    } catch {
      setDecryptError("Senha incorreta para destrancar sua chave privada.");
    } finally {
      setUnlocking(false);
    }
  }

  async function handleByokDecrypt(e: FormEvent) {
    e.preventDefault();
    if (!target?.encryptedProfile) return;
    setUnlocking(true);
    setDecryptError(null);
    try {
      const data = await decryptEnvelope<ShippingProfilePayload>(
        target.encryptedProfile,
        byokPrivateKey,
      );
      setDecrypted(data);
      setByokPrivateKey("");
    } catch {
      setDecryptError(
        "Não foi possível descriptografar. Verifique se a chave privada PEM corresponde à chave pública cadastrada.",
      );
    } finally {
      setUnlocking(false);
    }
  }

  async function handleFileUpload(file: File | undefined) {
    if (!file) return;
    const text = await file.text();
    setByokPrivateKey(text);
  }

  async function copyFullAddress() {
    if (!decrypted) return;
    const lines = [
      `Destinatário: ${decrypted.nomeCompleto}`,
      `Endereço: ${decrypted.rua}, ${decrypted.semNumero ? "S/N" : decrypted.numero}${decrypted.complemento ? ` (${decrypted.complemento})` : ""}`,
      [decrypted.bairro, decrypted.cidade, decrypted.uf].filter(Boolean).join(" / "),
      `CEP: ${formatCepDisplay(decrypted.cep)}`,
      decrypted.referencia ? `Referência: ${decrypted.referencia}` : null,
      `Tamanho de roupa: ${decrypted.tamanhoRoupa}`,
      `Tamanho de calçado: ${decrypted.tamanhoCalcado}`,
      decrypted.observacaoEnvio ? `Observação: ${decrypted.observacaoEnvio}` : null,
    ].filter(Boolean);

    await navigator.clipboard.writeText(lines.join("\n"));
    setCopiedAddr(true);
    setTimeout(() => setCopiedAddr(false), 2000);
  }

  if (!target) {
    return (
      <div className={`${cardClass} p-6 text-center text-soft`}>
        Sorteio ainda não atribuído para sua conta.
      </div>
    );
  }

  if (stage === "sealed") {
    return (
      <div
        className={`${cardClass} flex flex-col items-center justify-center px-6 py-14 text-center animate-fade-in`}
      >
        <Badge tone="ok">Sorteio pronto</Badge>
        <h2 className="type-heading mt-4 max-w-md text-ink">
          Hora de <span className="type-accent font-normal text-[33px]">descobrir</span> quem você
          tirou
        </h2>
        <p className="mt-2 max-w-sm text-[14px] text-soft">
          Confira se não tem ninguém olhando sua tela antes de abrir o resultado.
        </p>
        <div className="mt-7">
          <Button variant="primary" size="lg" onClick={startRevealAnimation}>
            <Sparkles className="h-4 w-4" />
            Revelar meu amigo secreto
          </Button>
        </div>
      </div>
    );
  }

  if (stage === "rolling") {
    const shown = rollingCandidate ?? { id: target.id, username: "..." };
    const ringColor = personColor(shown.id);
    return (
      <div
        className={`${cardClass} flex flex-col items-center justify-center px-6 py-14 text-center`}
      >
        <p className="type-label text-soft">Sorteando</p>
        <div
          key={rollStep}
          className="hs-slot-tick mt-5 flex flex-col items-center gap-3 rounded-2xl border bg-surface/80 px-10 py-7"
          style={{ borderColor: ringColor }}
        >
          <Avatar name={shown.username} seed={shown.id} size="lg" />
          <span className="type-heading text-ink">{shown.username}</span>
        </div>
        <p className="mt-5 font-mono text-[11px] uppercase tracking-widest text-soft">
          Desacelerando...
        </p>
      </div>
    );
  }

  const targetColor = personColor(target.id);

  return (
    <div className="space-y-4 animate-fade-in">
      <div
        className={`${cardClass} relative overflow-hidden p-6 ${justRevealed ? "animate-pop" : ""}`}
        style={
          justRevealed
            ? {
                borderColor: targetColor,
              }
            : undefined
        }
      >
        {justRevealed ? (
          <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
            {BURST_PARTICLES.map((p) => (
              <span
                key={p.id}
                className="hs-particle absolute top-1/2 left-12 h-2 w-2 rounded-full"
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
        ) : null}

        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div
              className="rounded-full p-0.5"
              style={{ boxShadow: `0 0 0 2px ${targetColor}` }}
            >
              <Avatar name={target.username} seed={target.id} size="lg" />
            </div>
            <div>
              <p className="type-label text-soft">Você tirou</p>
              <h2 className="type-heading mt-1 text-ink">{target.username}</h2>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {target.hasSubmittedProfile ? (
              <Badge tone="ok">Endereço enviado</Badge>
            ) : (
              <Badge tone="warn">Aguardando confirmação</Badge>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={startRevealAnimation}
              title="Rever animação da revelação"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Rever
            </Button>
          </div>
        </div>
      </div>

      {!target.encryptedProfile ? (
        <div className={`${cardClass} p-6 text-[14px] text-soft`}>
          <strong className="text-ink">{target.username}</strong> ainda não confirmou os dados de
          envio. Assim que confirmar, o endereço criptografado aparecerá aqui para você abrir.
        </div>
      ) : keyMismatch ? (
        <div className={`${cardClass} space-y-2.5 border-warn/40 bg-warn/10 p-6 text-[14px] text-soft`}>
          <p className="font-semibold text-ink">
            Endereço criptografado com sua chave antiga
          </p>
          <p>
            Como você redefiniu sua senha depois que{" "}
            <strong className="text-ink">{target.username}</strong> salvou os dados de envio, sua
            chave nova não consegue abrir essa cópia antiga.
          </p>
          <p>
            Peça pelo <strong className="text-ink">Chat anônimo</strong> para{" "}
            <strong className="text-ink">{target.username}</strong> abrir a aba{" "}
            <strong className="text-ink">Meus dados</strong> e clicar uma vez em{" "}
            <strong className="text-ink">Atualizar dados criptografados</strong> — assim o endereço
            aparecerá aqui automaticamente com a sua chave nova.
          </p>
        </div>
      ) : decrypted ? (
        <div className={`${cardClass} space-y-5 p-6`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <LockOpen className="h-4 w-4 text-ok" />
              <span className="type-label text-ok">Descriptografado localmente</span>
            </div>
            <Button variant="secondary" size="sm" onClick={() => void copyFullAddress()}>
              {copiedAddr ? <Check className="h-3.5 w-3.5 text-ok" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedAddr ? "Copiado" : "Copiar tudo"}
            </Button>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-lg border border-line bg-surface/60 p-4">
              <p className="type-label text-soft">Quem vai receber</p>
              <p className="mt-2 text-[15px] font-semibold text-ink">{decrypted.nomeCompleto}</p>
            </div>

            <div className="rounded-lg border border-line bg-surface/60 p-4">
              <p className="type-label text-soft">Tamanhos</p>
              <div className="mt-2 flex flex-wrap gap-3 text-[14px]">
                <div>
                  <span className="text-soft">Roupa: </span>
                  <strong className="text-ink">{decrypted.tamanhoRoupa}</strong>
                </div>
                <div>
                  <span className="text-soft">Calçado: </span>
                  <strong className="text-ink">{decrypted.tamanhoCalcado}</strong>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-line bg-surface/60 p-4 space-y-1.5">
            <p className="type-label text-soft">Endereço de entrega</p>
            <p className="pt-1 text-[15px] font-semibold text-ink">
              {decrypted.rua}, {decrypted.semNumero ? "Sem número" : decrypted.numero}
              {decrypted.complemento ? ` (${decrypted.complemento})` : ""}
            </p>
            <p className="text-[14px] text-soft">
              {[decrypted.bairro, decrypted.cidade, decrypted.uf].filter(Boolean).join(" / ")}
            </p>
            <p className="font-mono text-[13px] text-ink">
              CEP {formatCepDisplay(decrypted.cep)}
            </p>
            {decrypted.referencia ? (
              <p className="pt-1 text-[13px] text-soft">
                <strong className="text-ink">Referência:</strong> {decrypted.referencia}
              </p>
            ) : null}
          </div>

          {decrypted.observacaoEnvio ? (
            <div className="rounded-lg border border-line bg-surface/60 p-4">
              <p className="type-label text-soft">Observação do envio</p>
              <p className="mt-2 whitespace-pre-wrap text-[14px] text-ink">
                {decrypted.observacaoEnvio}
              </p>
            </div>
          ) : null}
        </div>
      ) : me.user.keyMode === "managed" ? (
        <form onSubmit={handleUnlockWithPassword} className={`${cardClass} space-y-4 p-6`}>
          <div className="flex items-center gap-2 text-ink">
            <KeyRound className="h-4 w-4 text-soft" />
            <h3 className="type-heading-sm">Destrancar chave privada</h3>
          </div>
          <p className="text-[14px] text-soft">
            Digite sua senha de login para destrancar sua chave privada localmente no navegador e
            ler os dados de entrega de <strong className="text-ink">{target.username}</strong>.
            Nenhum dado é enviado ao servidor nessa etapa.
          </p>
          <Field label="Sua senha de login" error={decryptError ?? undefined}>
            <input
              type="password"
              value={unlockPassword}
              onChange={(e) => setUnlockPassword(e.target.value)}
              placeholder="Sua senha"
              required
              className={inputClass}
            />
          </Field>
          <Button type="submit" variant="primary" disabled={unlocking || !unlockPassword}>
            {unlocking ? "Descriptografando..." : "Abrir endereço"}
          </Button>
        </form>
      ) : (
        <div className={`${cardClass} space-y-5 p-6`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-ink">
              <KeyRound className="h-4 w-4 text-soft" />
              <h3 className="type-heading-sm">Descriptografar com sua chave privada</h3>
            </div>
            <button
              type="button"
              onClick={() => setShowOffline((v) => !v)}
              className="inline-flex items-center gap-1.5 font-mono text-[11px] text-soft underline underline-offset-4 hover:text-ink"
            >
              <Terminal className="h-3.5 w-3.5" />
              {showOffline ? "Esconder modo terminal" : "Abrir offline no terminal"}
            </button>
          </div>

          <p className="text-[14px] text-soft">
            Como você cadastrou sua própria chave pública (fingerprint{" "}
            <span className="font-mono text-ink">{me.user.publicKeyFingerprint}</span>), cole ou
            carregue sua chave privada PKCS#8 abaixo. Tudo roda 100% na memória do navegador.
          </p>

          <form onSubmit={handleByokDecrypt} className="space-y-4">
            <Field
              label="Chave privada PEM (-----BEGIN PRIVATE KEY-----)"
              error={decryptError ?? undefined}
              right={
                <label className="inline-flex cursor-pointer items-center gap-1.5 font-mono text-[11px] text-soft hover:text-ink">
                  <Upload className="h-3 w-3" />
                  Carregar .pem
                  <input
                    type="file"
                    accept=".pem,.key,.txt"
                    className="hidden"
                    onChange={(e) => void handleFileUpload(e.target.files?.[0])}
                  />
                </label>
              }
            >
              <textarea
                rows={5}
                value={byokPrivateKey}
                onChange={(e) => setByokPrivateKey(e.target.value)}
                placeholder={"-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----"}
                required
                className={`${textareaClass} font-mono text-[11px]`}
              />
            </Field>
            <Button type="submit" variant="primary" disabled={unlocking || !byokPrivateKey.trim()}>
              {unlocking ? "Descriptografando..." : "Descriptografar localmente"}
            </Button>
          </form>

          {showOffline ? (
            <div className="space-y-2 rounded-lg border border-line bg-canvas p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="type-label text-soft">Comando offline (Node / Bun)</span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={async () => {
                    if (!target.encryptedProfile) return;
                    await navigator.clipboard.writeText(
                      buildOfflineDecryptSnippet(target.encryptedProfile),
                    );
                    setCopiedSnippet(true);
                    setTimeout(() => setCopiedSnippet(false), 2000);
                  }}
                >
                  {copiedSnippet ? <Check className="h-3.5 w-3.5 text-ok" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedSnippet ? "Copiado" : "Copiar comando"}
                </Button>
              </div>
              <pre className="max-h-56 overflow-auto font-mono text-[11px] text-soft">
                {buildOfflineDecryptSnippet(target.encryptedProfile)}
              </pre>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
