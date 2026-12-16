import { type FormEvent, useEffect, useState } from "react";
import { Check, Copy, KeyRound, LockOpen, Terminal, Upload } from "lucide-react";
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

function formatPhoneDisplay(phone: string): string {
  const d = phone.replace(/\D/g, "");
  if (d.length === 11) return `+55 (${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `+55 (${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `+55 ${phone}`;
}

export function TargetView({ me }: { me: MeResponse }) {
  const target = me.target;
  const [decrypted, setDecrypted] = useState<ShippingProfilePayload | null>(null);
  const [decryptError, setDecryptError] = useState<string | null>(null);
  const [unlockPassword, setUnlockPassword] = useState("");
  const [unlocking, setUnlocking] = useState(false);

  const [byokPrivateKey, setByokPrivateKey] = useState("");
  const [showOffline, setShowOffline] = useState(false);
  const [copiedAddr, setCopiedAddr] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function tryAutoDecrypt() {
      if (
        !target?.encryptedProfile ||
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
  }, [me.user.encryptedPrivateKey, me.user.keyMode, target?.encryptedProfile]);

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
      `Telefone: ${formatPhoneDisplay(decrypted.telefone)}`,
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

  return (
    <div className="space-y-4 animate-fade-in">
      <div className={`${cardClass} flex flex-wrap items-center justify-between gap-4 p-6`}>
        <div className="flex items-center gap-4">
          <Avatar name={target.username} seed={target.id} size="lg" />
          <div>
            <p className="type-label text-soft">Você tirou</p>
            <h2 className="type-heading mt-1 text-ink">{target.username}</h2>
          </div>
        </div>
        {target.hasSubmittedProfile ? (
          <Badge tone="ok">Endereço enviado</Badge>
        ) : (
          <Badge tone="warn">Aguardando preencher endereço</Badge>
        )}
      </div>

      {!target.encryptedProfile ? (
        <div className={`${cardClass} p-6 text-[14px] text-soft`}>
          <strong className="text-ink">{target.username}</strong> ainda não preencheu os dados de
          envio. Assim que salvar, o endereço criptografado aparecerá aqui para você abrir.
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
              <p className="mt-1 font-mono text-[13px] text-soft">
                {formatPhoneDisplay(decrypted.telefone)}
              </p>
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
