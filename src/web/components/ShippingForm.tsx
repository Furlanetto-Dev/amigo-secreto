import { type FormEvent, useState } from "react";
import { CheckCircle2, ExternalLink, Lock, ShieldCheck } from "lucide-react";
import { encryptForRecipient } from "@/shared/crypto";
import { shippingProfileSchema } from "@/shared/schemas";
import type { ShippingProfilePayload } from "@/shared/types";
import { api, ApiError } from "@/web/lib/api";
import {
  Badge,
  Button,
  cardClass,
  Field,
  inputClass,
  textareaClass,
} from "@/web/components/ui";

function formatCep(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 8);
  if (digits.length > 5) return `${digits.slice(0, 5)}-${digits.slice(5)}`;
  return digits;
}

function formatPhone(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 11);
  if (digits.length <= 2) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

export function ShippingForm({
  recipientPublicKeyPem,
  recipientFingerprint,
  alreadySubmitted,
  profileUpdatedAt,
  onSaved,
}: {
  recipientPublicKeyPem: string;
  recipientFingerprint: string;
  alreadySubmitted: boolean;
  profileUpdatedAt: string | null;
  onSaved: () => void;
}) {
  const [cep, setCep] = useState("");
  const [rua, setRua] = useState("");
  const [numero, setNumero] = useState("");
  const [semNumero, setSemNumero] = useState(false);
  const [complemento, setComplemento] = useState("");
  const [bairro, setBairro] = useState("");
  const [cidade, setCidade] = useState("");
  const [uf, setUf] = useState("");
  const [referencia, setReferencia] = useState("");
  const [nomeCompleto, setNomeCompleto] = useState("");
  const [telefone, setTelefone] = useState("");
  const [tamanhoRoupa, setTamanhoRoupa] = useState("");
  const [tamanhoCalcado, setTamanhoCalcado] = useState("");
  const [observacaoEnvio, setObservacaoEnvio] = useState("");

  const [cepLoading, setCepLoading] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedJustNow, setSavedJustNow] = useState(false);

  async function lookupCep(rawCep: string) {
    const digits = rawCep.replace(/\D/g, "");
    if (digits.length !== 8) return;
    setCepLoading(true);
    try {
      const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        erro?: boolean;
        logradouro?: string;
        bairro?: string;
        localidade?: string;
        uf?: string;
      };
      if (data.erro) return;
      if (data.logradouro && !rua) setRua(data.logradouro);
      if (data.bairro && !bairro) setBairro(data.bairro);
      if (data.localidade) setCidade(data.localidade);
      if (data.uf) setUf(data.uf);
    } catch {
      // Consulta opcional de CEP falhou; usuário preenche manualmente
    } finally {
      setCepLoading(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFieldErrors({});
    setSubmitError(null);
    setSavedJustNow(false);

    const parsed = shippingProfileSchema.safeParse({
      cep,
      rua,
      numero: semNumero ? "S/N" : numero,
      semNumero,
      complemento,
      bairro,
      cidade,
      uf: uf.toUpperCase(),
      referencia,
      nomeCompleto,
      telefone,
      tamanhoRoupa,
      tamanhoCalcado,
      observacaoEnvio,
    });

    if (!parsed.success) {
      const errs: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] ?? "form");
        if (!errs[key]) errs[key] = issue.message;
      }
      setFieldErrors(errs);
      return;
    }

    setSaving(true);
    try {
      const payload: ShippingProfilePayload = {
        ...parsed.data,
        updatedAt: new Date().toISOString(),
      };
      const envelope = await encryptForRecipient(payload, recipientPublicKeyPem);
      await api.saveEncryptedProfile(envelope);
      setSavedJustNow(true);
      onSaved();
    } catch (err) {
      setSubmitError(err instanceof ApiError ? err.message : "Erro ao criptografar e salvar.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4 animate-fade-in">
      <div className={`${cardClass} flex flex-wrap items-center justify-between gap-3 px-5 py-4`}>
        <div className="flex items-center gap-3">
          <Lock className="h-4 w-4 text-ok" />
          <div className="text-[13px]">
            <p className="font-medium text-ink">
              Criptografado no seu navegador para quem tirou você
            </p>
            <p className="text-soft">
              Chave pública anônima:{" "}
              <span className="font-mono text-ink">{recipientFingerprint}</span>
            </p>
          </div>
        </div>
        {alreadySubmitted ? (
          <Badge tone="ok">
            <CheckCircle2 className="h-3 w-3" />
            Dados enviados
          </Badge>
        ) : (
          <Badge tone="warn">Pendente</Badge>
        )}
      </div>

      {alreadySubmitted ? (
        <div className="rounded-xl border border-line bg-surface/60 px-4 py-3 text-[13px] text-soft">
          Seus dados já foram salvos criptografados
          {profileUpdatedAt
            ? ` em ${new Date(profileUpdatedAt).toLocaleString("pt-BR")}`
            : ""}
          . Por segurança, nem você nem o servidor conseguem reler o pacote salvo. Para corrigir
          algum campo, basta preencher novamente e salvar por cima.
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className={`${cardClass} space-y-6 p-6`}>
        <div className="space-y-4">
          <p className="type-label text-soft">Endereço de entrega</p>

          <Field
            label="CEP"
            error={fieldErrors.cep}
            right={
              <a
                href="https://buscacepinter.correios.com.br/app/endereco/index.php"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[12px] text-soft underline underline-offset-4 hover:text-ink"
              >
                Não sei meu CEP
                <ExternalLink className="h-3 w-3" />
              </a>
            }
          >
            <div className="relative">
              <input
                type="text"
                inputMode="numeric"
                value={cep}
                onChange={(e) => {
                  const formatted = formatCep(e.target.value);
                  setCep(formatted);
                  if (formatted.replace(/\D/g, "").length === 8) {
                    void lookupCep(formatted);
                  }
                }}
                placeholder="Ex.: 05410-001"
                className={`${inputClass} font-mono`}
              />
              {cepLoading ? (
                <span className="absolute top-1/2 right-3 -translate-y-1/2 font-mono text-[11px] text-soft">
                  Buscando...
                </span>
              ) : null}
            </div>
          </Field>

          <Field label="Rua / Avenida" error={fieldErrors.rua}>
            <input
              type="text"
              value={rua}
              onChange={(e) => setRua(e.target.value)}
              placeholder="Ex.: Avenida dos Leones"
              className={inputClass}
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Número" error={fieldErrors.numero}>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={semNumero ? "" : numero}
                  disabled={semNumero}
                  onChange={(e) => setNumero(e.target.value)}
                  placeholder="Ex.: 1234"
                  className={inputClass}
                />
                <label className="flex shrink-0 cursor-pointer items-center gap-2 rounded-md border border-line-hi bg-surface px-3 h-11 text-[13px] text-soft hover:text-ink">
                  <input
                    type="checkbox"
                    checked={semNumero}
                    onChange={(e) => setSemNumero(e.target.checked)}
                    className="h-4 w-4 accent-ink"
                  />
                  Sem número
                </label>
              </div>
            </Field>

            <Field label="Complemento (opcional)" error={fieldErrors.complemento}>
              <input
                type="text"
                value={complemento}
                onChange={(e) => setComplemento(e.target.value)}
                placeholder="Ex.: Apto 201, Bloco B"
                className={inputClass}
              />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-6">
            <div className="sm:col-span-2">
              <Field label="Bairro" error={fieldErrors.bairro}>
                <input
                  type="text"
                  value={bairro}
                  onChange={(e) => setBairro(e.target.value)}
                  placeholder="Ex.: Pinheiros"
                  className={inputClass}
                />
              </Field>
            </div>
            <div className="sm:col-span-3">
              <Field label="Cidade" error={fieldErrors.cidade}>
                <input
                  type="text"
                  value={cidade}
                  onChange={(e) => setCidade(e.target.value)}
                  placeholder="Ex.: São Paulo"
                  className={inputClass}
                />
              </Field>
            </div>
            <div className="sm:col-span-1">
              <Field label="UF" error={fieldErrors.uf}>
                <input
                  type="text"
                  maxLength={2}
                  value={uf}
                  onChange={(e) => setUf(e.target.value.toUpperCase())}
                  placeholder="SP"
                  className={`${inputClass} font-mono uppercase`}
                />
              </Field>
            </div>
          </div>

          <Field
            label="Referência (opcional)"
            error={fieldErrors.referencia}
            right={
              <span className="font-mono text-[11px] text-soft">{referencia.length} / 128</span>
            }
          >
            <textarea
              rows={2}
              maxLength={128}
              value={referencia}
              onChange={(e) => setReferencia(e.target.value)}
              placeholder="Ex.: Entre ruas, cor do edifício, não tem campainha."
              className={textareaClass}
            />
          </Field>
        </div>

        <hr className="border-line" />

        <div className="space-y-4">
          <div>
            <p className="type-label text-soft">Dados de quem vai receber</p>
            <p className="mt-1 text-[13px] text-soft">
              Usado apenas caso haja algum problema na entrega.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Nome completo" error={fieldErrors.nomeCompleto}>
              <input
                type="text"
                value={nomeCompleto}
                onChange={(e) => setNomeCompleto(e.target.value)}
                placeholder="Nome e sobrenome"
                className={inputClass}
              />
            </Field>

            <Field label="Telefone de contato" error={fieldErrors.telefone}>
              <div className="flex overflow-hidden rounded-md border border-line-hi bg-surface focus-within:border-ink">
                <span className="flex items-center border-r border-line-hi px-3 font-mono text-[13px] text-soft select-none">
                  BR +55
                </span>
                <input
                  type="tel"
                  inputMode="numeric"
                  value={telefone}
                  onChange={(e) => setTelefone(formatPhone(e.target.value))}
                  placeholder="(11) 96123-4567"
                  className="h-11 w-full bg-transparent px-3 text-[15px] text-ink placeholder:text-faint focus:outline-none"
                />
              </div>
            </Field>
          </div>
        </div>

        <hr className="border-line" />

        <div className="space-y-4">
          <p className="type-label text-soft">Tamanhos e envio</p>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Tamanho de roupa" error={fieldErrors.tamanhoRoupa}>
              <input
                type="text"
                value={tamanhoRoupa}
                onChange={(e) => setTamanhoRoupa(e.target.value)}
                placeholder="Ex.: M, G, GG, 42"
                className={inputClass}
              />
            </Field>

            <Field label="Tamanho de calçado" error={fieldErrors.tamanhoCalcado}>
              <input
                type="text"
                value={tamanhoCalcado}
                onChange={(e) => setTamanhoCalcado(e.target.value)}
                placeholder="Ex.: 39, 41/42"
                className={inputClass}
              />
            </Field>
          </div>

          <Field
            label="Observação do envio (opcional)"
            error={fieldErrors.observacaoEnvio}
            right={
              <span className="font-mono text-[11px] text-soft">
                {observacaoEnvio.length} / 500
              </span>
            }
          >
            <textarea
              rows={3}
              maxLength={500}
              value={observacaoEnvio}
              onChange={(e) => setObservacaoEnvio(e.target.value)}
              placeholder="Ex.: Horário comercial na portaria, avisar antes de entregar, restrição de endereço..."
              className={textareaClass}
            />
          </Field>
        </div>

        {submitError ? (
          <div className="rounded-md border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-[13px] text-danger">
            {submitError}
          </div>
        ) : null}

        {savedJustNow ? (
          <div className="flex items-center gap-2 rounded-md border border-ok/30 bg-ok/10 px-3.5 py-2.5 text-[13px] text-ok">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            Dados criptografados com sucesso e salvos no banco.
          </div>
        ) : null}

        <div className="flex justify-end">
          <Button type="submit" variant="primary" size="lg" disabled={saving}>
            {saving
              ? "Criptografando e salvando..."
              : alreadySubmitted
                ? "Atualizar dados criptografados"
                : "Criptografar e salvar"}
          </Button>
        </div>
      </form>
    </div>
  );
}
