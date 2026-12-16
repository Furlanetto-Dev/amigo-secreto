import { type FormEvent, useState } from "react";
import { Lock } from "lucide-react";
import { api, ApiError } from "@/web/lib/api";
import { Button, cardClass, Field, inputClass, Logo } from "@/web/components/ui";

export function GateScreen({ onUnlocked }: { onUnlocked: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!password.trim()) return;
    setLoading(true);
    setError(null);
    try {
      await api.unlockGate(password);
      onUnlocked();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Erro ao validar a senha.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="grain flex min-h-dvh flex-col items-center justify-center px-4 py-12">
      <div className="w-full max-w-md space-y-6 animate-fade-in">
        <div className="flex flex-col items-center text-center">
          <Logo size="lg" />
          <p className="mt-2 text-[14px] text-soft">
            Acesso restrito ao grupo. Insira a senha compartilhada para continuar.
          </p>
        </div>

        <form onSubmit={handleSubmit} className={`${cardClass} space-y-5 p-6`}>
          <Field
            label="Senha de acesso do site"
            error={error ?? undefined}
            right={<Lock className="h-3.5 w-3.5 text-faint" />}
          >
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Cole ou digite a senha do grupo"
              autoFocus
              autoComplete="off"
              className={`${inputClass} font-mono text-[13px]`}
            />
          </Field>

          <Button
            type="submit"
            variant="primary"
            size="lg"
            className="w-full"
            disabled={loading || !password.trim()}
          >
            {loading ? "Validando..." : "Liberar acesso"}
          </Button>
        </form>
      </div>
    </div>
  );
}
