import { type FormEvent, useState } from "react";
import { Info } from "lucide-react";
import {
  deriveClientSecrets,
  exportKeyWrapKeyBase64,
  generateRsaKeyPair,
  randomSaltHex,
  wrapPrivateKeyPem,
} from "@/shared/crypto";
import type { EventPhase } from "@/shared/types";
import { api, ApiError, saveSessionWrapKey } from "@/web/lib/api";
import { CountdownBanner } from "@/web/components/CountdownBanner";
import {
  Badge,
  Button,
  cardClass,
  Field,
  inputClass,
  Logo,
  Segmented,
} from "@/web/components/ui";

export function AuthScreen({
  phase,
  countdownAt,
  revealAt,
  onAuthenticated,
}: {
  phase: EventPhase;
  countdownAt: string | null;
  revealAt: string | null;
  onAuthenticated: () => void;
}) {
  const [tab, setTab] = useState<"login" | "register">(phase === "open" ? "register" : "login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const challenge = await api.authChallenge(username.trim());
      const secrets = await deriveClientSecrets(
        password,
        challenge.authSalt,
        challenge.keyWrapSalt,
      );
      await api.login({
        username: username.trim(),
        authVerifier: secrets.authVerifier,
      });
      if (challenge.keyMode === "managed") {
        const b64 = await exportKeyWrapKeyBase64(secrets.keyWrapKey);
        saveSessionWrapKey(b64);
      }
      onAuthenticated();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Erro ao entrar.");
    } finally {
      setLoading(false);
    }
  }

  async function handleRegister(e: FormEvent) {
    e.preventDefault();
    if (password.length < 4) {
      setError("Use uma senha de pelo menos 4 caracteres.");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const authSalt = randomSaltHex();
      const keyWrapSalt = randomSaltHex();
      const secrets = await deriveClientSecrets(password, authSalt, keyWrapSalt);
      const pair = await generateRsaKeyPair();
      const encryptedPrivateKey = await wrapPrivateKeyPem(pair.privateKeyPem, secrets.keyWrapKey);

      await api.register({
        username: username.trim(),
        authVerifier: secrets.authVerifier,
        authSalt,
        keyWrapSalt,
        keyMode: "managed",
        publicKeyPem: pair.publicKeyPem,
        encryptedPrivateKey,
      });

      const b64 = await exportKeyWrapKeyBase64(secrets.keyWrapKey);
      saveSessionWrapKey(b64);
      onAuthenticated();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Erro ao criar conta.",
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grain flex min-h-dvh flex-col">
      {phase === "drawn" ? (
        <header className="border-b border-warn/30 bg-warn/10 px-4 py-3 text-center">
          <div className="mx-auto flex max-w-2xl items-center justify-center gap-2.5 text-[13px] text-warn">
            <Info className="h-4 w-4 shrink-0" />
            <p>
              <strong className="font-semibold text-ink">
                Inscrições encerradas: o amigo secreto já foi sorteado.
              </strong>{" "}
              Não é mais possível criar novas contas. Entre com o login que você já cadastrou.
            </p>
          </div>
        </header>
      ) : null}

      <div className="flex flex-1 flex-col items-center justify-center px-4 py-12">
        <div className="w-full max-w-md space-y-6 animate-fade-in">
          <div className="flex flex-col items-center text-center">
            <Logo size="lg" />
            <p className="mt-2 text-[14px] text-soft">
              {phase === "open"
                ? "Inscrições abertas. Crie sua conta para participar do sorteio."
                : "Entre na sua conta para ver quem você tirou e preencher seus dados."}
            </p>
          </div>

          {phase === "open" ? (
            <CountdownBanner
              targetDate={countdownAt}
              title="Até o sorteio"
              finishedText="Aguardando o sorteio"
              compact
            />
          ) : (
            <CountdownBanner
              targetDate={revealAt}
              title="Dia do amigo secreto"
              finishedText="Chegou o dia!"
              compact
            />
          )}

          <div className={`${cardClass} space-y-5 p-6`}>
            {phase === "open" ? (
              <div className="flex justify-center">
                <Segmented
                  value={tab}
                  onChange={(next) => {
                    setTab(next);
                    setError(null);
                  }}
                  options={[
                    { value: "register", label: "Criar conta" },
                    { value: "login", label: "Entrar" },
                  ]}
                />
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 border-b border-line pb-3.5">
                <h1 className="type-heading-sm text-ink">Entrar</h1>
                <Badge tone="warn">Inscrições fechadas</Badge>
              </div>
            )}

            <form
              onSubmit={tab === "register" && phase === "open" ? handleRegister : handleLogin}
              className="space-y-4"
            >
              <Field label="Seu nome ou apelido">
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Ex: Jorge, Maria, Pedrinho"
                  autoComplete="username"
                  required
                  className={inputClass}
                />
              </Field>

              <Field label="Senha">
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Sua senha"
                  autoComplete={tab === "register" ? "new-password" : "current-password"}
                  required
                  className={inputClass}
                />
              </Field>

              {error ? (
                <div className="rounded-md border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-[13px] text-danger">
                  {error}
                </div>
              ) : null}

              <Button
                type="submit"
                variant="primary"
                size="lg"
                className="w-full"
                disabled={loading || !username.trim() || !password}
              >
                {loading
                  ? tab === "register" && phase === "open"
                    ? "Criando conta..."
                    : "Entrando..."
                  : tab === "register" && phase === "open"
                    ? "Criar conta"
                    : "Entrar"}
              </Button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
