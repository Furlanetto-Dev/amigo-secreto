import { type FormEvent, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  KeyRound,
  Lock,
  MessageSquare,
  ShieldCheck,
} from "lucide-react";
import {
  deriveClientSecrets,
  exportKeyWrapKeyBase64,
  generateRsaKeyPair,
  randomSaltHex,
  wrapPrivateKeyPem,
} from "@/shared/crypto";
import type { EventPhase } from "@/shared/types";
import { api, ApiError, saveSessionWrapKey } from "@/web/lib/api";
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
  const [phase, setPhase] = useState<EventPhase>("open");
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [completed, setCompleted] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setChecking(true);
      setLoadError(null);
      try {
        const info = await api.getPasswordResetInfo(token);
        if (!cancelled) {
          setUsername(info.username);
          setPhase(info.phase);
          setExpiresAt(info.expiresAt);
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
      const { publicKeyPem, privateKeyPem } = await generateRsaKeyPair();
      const encryptedPrivateKey = await wrapPrivateKeyPem(privateKeyPem, keyWrapKey);

      const res = await api.completePasswordReset({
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
      setPhase(res.phase);
      setCompleted(true);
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
      <div className="w-full max-w-[480px] space-y-6 animate-fade-in">
        <div className="flex items-center justify-between">
          <Logo size="md" />
          <Badge tone="neutral">
            <KeyRound className="h-3 w-3" />
            Redefinir senha
          </Badge>
        </div>

        {checking ? (
          <div className={`${cardClass} p-8 text-center text-[14px] text-soft`}>
            Verificando link de redefinição...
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
        ) : completed ? (
          <div className={`${cardClass} space-y-5 p-6 animate-fade-in`}>
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-ok" />
              <div className="space-y-1">
                <h1 className="type-heading-sm text-ink">Senha atualizada com sucesso!</h1>
                <p className="text-[14px] text-soft">
                  Sua conta <strong className="text-ink">{username}</strong> recebeu uma nova senha
                  e uma nova chave de criptografia. Seu sorteio e o chat anônimo continuam intactos.
                </p>
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-warn/35 bg-warn/10 p-4 text-[13px] text-soft">
              <p className="flex items-center gap-2 font-semibold text-ink">
                <MessageSquare className="h-4 w-4 text-warn" />
                O que você precisa fazer agora:
              </p>
              <ol className="list-decimal space-y-2 pl-5">
                {phase === "drawn" ? (
                  <li>
                    <strong className="text-ink">
                      Se o endereço de quem você tirou não aparecer ou acusar chave antiga:
                    </strong>{" "}
                    abra a aba <strong className="text-ink">Chat anônimo</strong> e peça para quem
                    você tirou entrar em <strong className="text-ink">Meus dados</strong> e clicar
                    uma vez em <strong className="text-ink">Atualizar dados criptografados</strong>.
                    Isso re-criptografa o endereço para a sua chave nova sem revelar quem é você.
                  </li>
                ) : null}
                <li>
                  <strong className="text-ink">Confira seus próprios dados:</strong> entre na aba{" "}
                  <strong className="text-ink">Meus dados</strong> e preencha ou salve seu endereço
                  (qualquer rascunho salvo com a senha antiga não pode mais ser recuperado).
                </li>
                <li>
                  <strong className="text-ink">Guarde bem sua nova senha:</strong> você já está
                  logado nesta sessão e também pode baixar o backup <span className="font-mono">.pem</span>{" "}
                  no topo do site.
                </li>
              </ol>
            </div>

            <Button variant="primary" size="lg" onClick={onDone} className="w-full">
              Entrar no Amigo Secreto
              <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className={`${cardClass} space-y-5 p-6`}>
            <div className="space-y-1.5">
              <h1 className="type-heading-sm text-ink">
                Nova senha para <span className="text-secreto">{username}</span>
              </h1>
              <p className="text-[14px] text-soft">
                Defina sua nova senha abaixo. Seu navegador vai gerar um novo par de chaves RSA
                localmente, mantendo seu sorteio e seu chat anônimo preservados.
              </p>
            </div>

            <div className="space-y-4">
              <Field
                label="Nova senha"
                hint="Guarde bem essa senha: ela destranca sua chave privada no navegador."
              >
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
              {busy ? "Gerando nova chave e salvando..." : "Salvar nova senha"}
            </Button>

            <div className="flex items-center justify-between gap-2 text-[11px] text-faint">
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-ok" />
                Chave gerada 100% no seu navegador
              </span>
              {expiresAt ? (
                <span className="font-mono">
                  Link válido até{" "}
                  {new Date(expiresAt).toLocaleTimeString("pt-BR", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              ) : null}
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
