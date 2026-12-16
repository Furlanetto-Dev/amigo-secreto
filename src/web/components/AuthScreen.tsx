import { type FormEvent, useState } from "react";
import { Info, KeyRound, Terminal } from "lucide-react";
import {
  deriveClientSecrets,
  exportKeyWrapKeyBase64,
  generateRsaKeyPair,
  importRsaPublicKey,
  randomSaltHex,
  wrapPrivateKeyPem,
} from "@/shared/crypto";
import type { EventPhase, KeyMode } from "@/shared/types";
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
  textareaClass,
} from "@/web/components/ui";

const OPENSSL_HELP = `openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out privada.pem
openssl pkey -in privada.pem -pubout -out publica.pem`;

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
  const [keyMode, setKeyMode] = useState<KeyMode>("managed");
  const [customPublicKeyPem, setCustomPublicKeyPem] = useState("");
  const [detectedFingerprint, setDetectedFingerprint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function validateCustomKey(pem: string) {
    setCustomPublicKeyPem(pem);
    setDetectedFingerprint(null);
    if (!pem.includes("-----END PUBLIC KEY-----")) return;
    try {
      const { fingerprint } = await importRsaPublicKey(pem);
      setDetectedFingerprint(fingerprint);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Chave pública PEM inválida.");
    }
  }

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setStatusNote("Derivando chave localmente...");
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
      setStatusNote(null);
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
      setStatusNote("Derivando chaves no navegador...");
      const secrets = await deriveClientSecrets(password, authSalt, keyWrapSalt);

      let publicKeyPem: string;
      let encryptedPrivateKey = null;

      if (keyMode === "managed") {
        setStatusNote("Gerando par RSA-2048 no navegador...");
        const pair = await generateRsaKeyPair();
        publicKeyPem = pair.publicKeyPem;
        encryptedPrivateKey = await wrapPrivateKeyPem(pair.privateKeyPem, secrets.keyWrapKey);
      } else {
        setStatusNote("Validando sua chave pública PEM...");
        const imported = await importRsaPublicKey(customPublicKeyPem);
        publicKeyPem = imported.normalizedPem;
      }

      setStatusNote("Criando conta...");
      await api.register({
        username: username.trim(),
        authVerifier: secrets.authVerifier,
        authSalt,
        keyWrapSalt,
        keyMode,
        publicKeyPem,
        encryptedPrivateKey,
      });

      if (keyMode === "managed") {
        const b64 = await exportKeyWrapKeyBase64(secrets.keyWrapKey);
        saveSessionWrapKey(b64);
      }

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
      setStatusNote(null);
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
                ? "Inscrições abertas. Crie sua conta para gerar suas chaves antes do sorteio."
                : "Entre na sua conta para revelar quem você tirou e preencher seus dados."}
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

            <Field
              label="Senha simples"
              hint={
                tab === "register" && keyMode === "managed"
                  ? "Guarde bem essa senha: ela destranca sua chave privada no navegador e não pode ser resetada pelo servidor."
                  : undefined
              }
            >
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

            {tab === "register" && phase === "open" ? (
              <div className="space-y-3 rounded-lg border border-line bg-surface/60 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-ink">
                    <KeyRound className="h-3.5 w-3.5 text-soft" />
                    Par de chaves RSA
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setKeyMode((prev) => (prev === "managed" ? "byok" : "managed"));
                      setError(null);
                    }}
                    className="font-mono text-[11px] text-soft underline underline-offset-4 hover:text-ink"
                  >
                    {keyMode === "managed"
                      ? "Usar minha própria chave"
                      : "Voltar para geração automática"}
                  </button>
                </div>

                {keyMode === "managed" ? (
                  <p className="text-[12px] text-soft">
                    O navegador gera automaticamente um par RSA-2048. A chave privada é cifrada com
                    a sua senha antes de sair do dispositivo.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    <p className="text-[12px] text-soft">
                      Cole apenas sua <strong className="text-ink">chave pública RSA (PEM)</strong>.
                      Sua chave privada nunca será enviada ao servidor. Não compartilhe sua chave
                      pública com o grupo para não revelar quem você tirou.
                    </p>
                    <div className="rounded-md border border-line bg-canvas p-2.5">
                      <div className="mb-1 flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-soft">
                        <Terminal className="h-3 w-3" />
                        Gerar via OpenSSL
                      </div>
                      <pre className="overflow-x-auto font-mono text-[11px] text-soft">
                        {OPENSSL_HELP}
                      </pre>
                    </div>
                    <textarea
                      rows={5}
                      value={customPublicKeyPem}
                      onChange={(e) => void validateCustomKey(e.target.value)}
                      placeholder={"-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----"}
                      required
                      className={`${textareaClass} font-mono text-[11px]`}
                    />
                    {detectedFingerprint ? (
                      <Badge tone="ok">Fingerprint válido: {detectedFingerprint}</Badge>
                    ) : null}
                  </div>
                )}
              </div>
            ) : null}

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
                ? (statusNote ?? "Processando...")
                : tab === "register" && phase === "open"
                  ? "Criar conta e gerar chaves"
                  : "Entrar"}
            </Button>
          </form>
        </div>
      </div>
      </div>
    </div>
  );
}
