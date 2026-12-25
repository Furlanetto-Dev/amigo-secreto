import { type FormEvent, useEffect, useState } from "react";
import { AlertTriangle, KeyRound, Lock } from "lucide-react";
import {
  deriveClientSecrets,
  exportKeyWrapKeyBase64,
  generateRsaKeyPair,
  importKeyWrapKeyBase64,
  randomSaltHex,
  unwrapPrivateKeyPem,
  wrapPrivateKeyPem,
} from "@/shared/crypto";
import type { EncryptedPrivateKeyBlob } from "@/shared/types";
import { api, ApiError, loadSessionWrapKey, saveSessionWrapKey } from "@/web/lib/api";
import { Badge, Button, cardClass, Field, inputClass, Logo } from "@/web/components/ui";

export function ResetPasswordScreen({
  token,
  onDone,
  onGoHome,
}: {
  token: string;
  onDone: () => void;
  onGoHome: () => void;
}) {
  const [checking, setChecking] = useState(true);
  const [username, setUsername] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [existingPublicKeyPem, setExistingPublicKeyPem] = useState<string | null>(null);
  const [existingEncryptedPrivateKey, setExistingEncryptedPrivateKey] =
    useState<EncryptedPrivateKeyBlob | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setChecking(true);
      setLoadError(null);
      try {
        const info = await api.getPasswordResetInfo(token);
        if (!cancelled) {
          setUsername(info.username);
          setExpiresAt(info.expiresAt);
          setExistingPublicKeyPem(info.publicKeyPem);
          setExistingEncryptedPrivateKey(info.encryptedPrivateKey);
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof ApiError
              ? err.message
              : "Link de redefinição inválido ou expirado. Peça um novo ao organizador.",
          );
        }
      } finally {
        if (!cancelled) setChecking(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (password.length < 4) {
      setError("Use uma senha com pelo menos 4 caracteres.");
      return;
    }
    if (password !== confirmPassword) {
      setError("As senhas não coincidem.");
      return;
    }

    setBusy(true);
    try {
      const authSalt = randomSaltHex();
      const keyWrapSalt = randomSaltHex();
      const { authVerifier, keyWrapKey } = await deriveClientSecrets(
        password,
        authSalt,
        keyWrapSalt,
      );

      let publicKeyPem: string;
      let privateKeyPem: string;

      // Reaproveita a chave salva localmente se o reset acontecer no mesmo navegador
      const localWrapB64 = loadSessionWrapKey();
      if (localWrapB64 && existingPublicKeyPem && existingEncryptedPrivateKey) {
        try {
          const oldWrapKey = await importKeyWrapKeyBase64(localWrapB64);
          privateKeyPem = await unwrapPrivateKeyPem(existingEncryptedPrivateKey, oldWrapKey);
          publicKeyPem = existingPublicKeyPem;
        } catch {
          const fresh = await generateRsaKeyPair();
          publicKeyPem = fresh.publicKeyPem;
          privateKeyPem = fresh.privateKeyPem;
        }
      } else {
        const fresh = await generateRsaKeyPair();
        publicKeyPem = fresh.publicKeyPem;
        privateKeyPem = fresh.privateKeyPem;
      }

      const encryptedPrivateKey = await wrapPrivateKeyPem(privateKeyPem, keyWrapKey);

      await api.completePasswordReset({
        token,
        authVerifier,
        authSalt,
        keyWrapSalt,
        keyMode: "managed",
        publicKeyPem,
        encryptedPrivateKey,
      });

      const wrapB64 = await exportKeyWrapKeyBase64(keyWrapKey);
      saveSessionWrapKey(wrapB64);
      onDone();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Não foi possível redefinir a senha agora.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center px-5 py-10">
      <div className="w-full max-w-[440px] space-y-6 animate-fade-in">
        <div className="flex items-center justify-between">
          <Logo size="md" />
          <Badge tone="neutral">
            <KeyRound className="h-3 w-3" />
            Redefinir senha
          </Badge>
        </div>

        {checking ? (
          <div className={`${cardClass} p-8 text-center text-[14px] text-soft`}>
            Verificando link...
          </div>
        ) : loadError ? (
          <div className={`${cardClass} space-y-4 p-6`}>
            <div className="flex items-start gap-3 text-danger">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
              <div className="space-y-1">
                <h1 className="type-heading-sm text-ink">Link inválido ou expirado</h1>
                <p className="text-[14px] text-soft">{loadError}</p>
              </div>
            </div>
            <Button variant="secondary" onClick={onGoHome} className="w-full">
              Ir para o início
            </Button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className={`${cardClass} space-y-5 p-6`}>
            <div className="space-y-1.5">
              <h1 className="type-heading-sm text-ink">
                Nova senha para <span className="text-secreto">{username}</span>
              </h1>
              <p className="text-[14px] text-soft">
                Escolha uma nova senha para voltar à sua conta.
              </p>
            </div>

            <div className="space-y-4">
              <Field label="Nova senha">
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Mínimo 4 caracteres"
                  autoComplete="new-password"
                  required
                  className={inputClass}
                />
              </Field>

              <Field label="Confirmar nova senha">
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repita a nova senha"
                  autoComplete="new-password"
                  required
                  className={inputClass}
                />
              </Field>
            </div>

            {error ? (
              <p className="rounded-lg border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-[13px] text-danger">
                {error}
              </p>
            ) : null}

            <Button
              type="submit"
              variant="primary"
              size="lg"
              disabled={busy || !password || !confirmPassword}
              className="w-full"
            >
              <Lock className="h-4 w-4" />
              {busy ? "Salvando..." : "Salvar nova senha"}
            </Button>

            {expiresAt ? (
              <p className="text-right font-mono text-[11px] text-faint">
                Link válido até{" "}
                {new Date(expiresAt).toLocaleTimeString("pt-BR", {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </p>
            ) : null}
          </form>
        )}
      </div>
    </div>
  );
}
