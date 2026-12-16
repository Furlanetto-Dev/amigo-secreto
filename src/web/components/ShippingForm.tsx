import { type FormEvent, useEffect, useRef, useState } from "react";
import { CheckCircle2, ExternalLink, KeyRound, Lock, Search, ShieldCheck, Upload } from "lucide-react";
import {
  decryptEnvelope,
  deriveClientSecrets,
  encryptForRecipient,
  exportKeyWrapKeyBase64,
  importKeyWrapKeyBase64,
  unwrapPrivateKeyPem,
} from "@/shared/crypto";
import { shippingProfileSchema } from "@/shared/schemas";
import type {
  EncryptedEnvelope,
  EncryptedPrivateKeyBlob,
  KeyMode,
  ShippingProfilePayload,
} from "@/shared/types";
import { api, ApiError, loadSessionWrapKey, saveSessionWrapKey } from "@/web/lib/api";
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

interface CepAddress {
  rua: string;
  bairro: string;
  cidade: string;
  uf: string;
}

async function fetchCepClientSide(digits: string): Promise<CepAddress | null> {
  // Consulta 100% direta do navegador (nunca passa pelo nosso servidor para preservar privacidade)
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 4500);
    const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`, {
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    if (res.ok) {
      const data = (await res.json()) as {
        erro?: boolean | string;
        logradouro?: string;
        bairro?: string;
        localidade?: string;
        uf?: string;
      };
      if (data.erro === true || data.erro === "true") return null;
      if (data.localidade || data.logradouro) {
        return {
          rua: data.logradouro ?? "",
          bairro: data.bairro ?? "",
          cidade: data.localidade ?? "",
          uf: (data.uf ?? "").toUpperCase(),
        };
      }
    }
  } catch {
    // Tenta fallback na BrasilAPI
  }

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 4500);
    const res = await fetch(`https://brasilapi.com.br/api/cep/v2/${digits}`, {
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      street?: string;
      neighborhood?: string;
      city?: string;
      state?: string;
    };
    if (data.city || data.street) {
      return {
        rua: data.street ?? "",
        bairro: data.neighborhood ?? "",
        cidade: data.city ?? "",
        uf: (data.state ?? "").toUpperCase(),
      };
    }
  } catch {
    return null;
  }

  return null;
}

export function ShippingForm({
  mode,
  recipientPublicKeyPem,
  recipientFingerprint,
  alreadySubmitted,
  profileUpdatedAt,
  draftEnvelope,
  keyMode,
  keyWrapSalt,
  encryptedPrivateKey,
  onSaved,
}: {
  mode: "draft" | "final";
  recipientPublicKeyPem: string;
  recipientFingerprint: string;
  alreadySubmitted: boolean;
  profileUpdatedAt: string | null;
  draftEnvelope: EncryptedEnvelope | null;
  keyMode: KeyMode;
  keyWrapSalt: string;
  encryptedPrivateKey: EncryptedPrivateKeyBlob | null;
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

  const [cepStatus, setCepStatus] = useState<{
    state: "idle" | "loading" | "found" | "not_found";
    text?: string;
  }>({ state: "idle" });
  const lastFetchedCepRef = useRef<string>("");
  const numeroInputRef = useRef<HTMLInputElement | null>(null);
  const prefilledFromDraftRef = useRef(false);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedJustNow, setSavedJustNow] = useState(false);

  // Re-criptografia manual de rascunho salvo antes do sorteio (quando a chave nao esta em memoria)
  const [reencryptPassword, setReencryptPassword] = useState("");
  const [reencryptPem, setReencryptPem] = useState("");
  const [reencryptBusy, setReencryptBusy] = useState(false);
  const [reencryptError, setReencryptError] = useState<string | null>(null);

  // Em modo draft (antes do sorteio), se o usuario ja salvou rascunho e a chave estiver destrancada, preenche os campos para facilitar edicao
  useEffect(() => {
    if (
      prefilledFromDraftRef.current ||
      !draftEnvelope ||
      keyMode !== "managed" ||
      !encryptedPrivateKey
    ) {
      return;
    }
    const wrapB64 = loadSessionWrapKey();
    if (!wrapB64) return;

    let cancelled = false;
    async function prefill() {
      try {
        const wrapKey = await importKeyWrapKeyBase64(wrapB64!);
        const privPem = await unwrapPrivateKeyPem(encryptedPrivateKey!, wrapKey);
        const data = await decryptEnvelope<ShippingProfilePayload>(draftEnvelope!, privPem);
        if (cancelled) return;
        prefilledFromDraftRef.current = true;
        setCep(formatCep(data.cep));
        lastFetchedCepRef.current = data.cep.replace(/\D/g, "");
        setRua(data.rua);
        setNumero(data.semNumero ? "" : data.numero);
        setSemNumero(data.semNumero);
        setComplemento(data.complemento);
        setBairro(data.bairro);
        setCidade(data.cidade);
        setUf(data.uf);
        setReferencia(data.referencia);
        setNomeCompleto(data.nomeCompleto);
        setTelefone(formatPhone(data.telefone));
        setTamanhoRoupa(data.tamanhoRoupa);
        setTamanhoCalcado(data.tamanhoCalcado);
        setObservacaoEnvio(data.observacaoEnvio);
      } catch {
        // ignora se nao conseguir abrir o rascunho
      }
    }
    void prefill();
    return () => {
      cancelled = true;
    };
  }, [draftEnvelope, encryptedPrivateKey, keyMode]);

  async function handleReencryptDraft(e: FormEvent) {
    e.preventDefault();
    if (!draftEnvelope) return;
    setReencryptBusy(true);
    setReencryptError(null);
    try {
      let privPem: string;
      if (keyMode === "managed") {
        if (!encryptedPrivateKey) throw new Error("Chave privada cifrada indisponível.");
        const secrets = await deriveClientSecrets(reencryptPassword, "unused", keyWrapSalt);
        privPem = await unwrapPrivateKeyPem(encryptedPrivateKey, secrets.keyWrapKey);
        const b64 = await exportKeyWrapKeyBase64(secrets.keyWrapKey);
        saveSessionWrapKey(b64);
      } else {
        privPem = reencryptPem;
      }

      const payload = await decryptEnvelope<ShippingProfilePayload>(draftEnvelope, privPem);
      const finalEnvelope = await encryptForRecipient(
        { ...payload, updatedAt: new Date().toISOString() },
        recipientPublicKeyPem,
      );
      await api.saveEncryptedProfile(finalEnvelope);
      setReencryptPassword("");
      setReencryptPem("");
      setSavedJustNow(true);
      onSaved();
    } catch {
      setReencryptError(
        keyMode === "managed"
          ? "Senha incorreta para destrancar seu rascunho."
          : "Chave privada PEM inválida para abrir seu rascunho.",
      );
    } finally {
      setReencryptBusy(false);
    }
  }

  async function lookupCep(rawCep: string, force = false) {
    const digits = rawCep.replace(/\D/g, "");
    if (digits.length !== 8) {
      setCepStatus({ state: "idle" });
      return;
    }
    if (!force && lastFetchedCepRef.current === digits) return;
    lastFetchedCepRef.current = digits;
    setCepStatus({ state: "loading", text: "Buscando endereço pelo CEP..." });

    const result = await fetchCepClientSide(digits);
    if (lastFetchedCepRef.current !== digits) return;

    if (!result) {
      setCepStatus({
        state: "not_found",
        text: "CEP não encontrado. Confira os dígitos ou preencha manualmente.",
      });
      return;
    }

    setRua(result.rua);
    setBairro(result.bairro);
    setCidade(result.cidade);
    setUf(result.uf);
    setCepStatus({
      state: "found",
      text: "Endereço preenchido automaticamente (consulta feita direto no seu navegador).",
    });

    if (result.rua && !semNumero && !numero) {
      numeroInputRef.current?.focus();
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
      if (mode === "draft") {
        await api.saveDraftProfile(envelope);
      } else {
        await api.saveEncryptedProfile(envelope);
      }
      setSavedJustNow(true);
      onSaved();
    } catch (err) {
      setSubmitError(err instanceof ApiError ? err.message : "Erro ao criptografar e salvar.");
    } finally {
      setSaving(false);
    }
  }

  const showPendingDraftForward =
    mode === "final" && Boolean(draftEnvelope) && !alreadySubmitted;

  return (
    <div className="space-y-4 animate-fade-in">
      <div className={`${cardClass} flex flex-wrap items-center justify-between gap-3 px-5 py-4`}>
        <div className="flex items-center gap-3">
          <Lock className="h-4 w-4 text-ok" />
          <div className="text-[13px]">
            <p className="font-medium text-ink">
              {mode === "draft"
                ? "Pré-cadastro criptografado com a sua própria chave pública"
                : "Criptografado no seu navegador para quem tirou você"}
            </p>
            <p className="text-soft">
              {mode === "draft"
                ? "O servidor nunca vê seu endereço. Após o sorteio, seu navegador re-criptografa automaticamente para quem te tirou."
                : "Chave pública anônima: "}
              {mode === "final" ? (
                <span className="font-mono text-ink">{recipientFingerprint}</span>
              ) : null}
            </p>
          </div>
        </div>
        {alreadySubmitted ? (
          <Badge tone="ok">
            <CheckCircle2 className="h-3 w-3" />
            {mode === "draft" ? "Rascunho salvo" : "Dados enviados"}
          </Badge>
        ) : (
          <Badge tone="warn">Pendente</Badge>
        )}
      </div>

      {showPendingDraftForward ? (
        <form
          onSubmit={handleReencryptDraft}
          className={`${cardClass} space-y-4 border-ok/35 bg-ok/5 p-5`}
        >
          <div className="flex items-center gap-2 text-ink">
            <KeyRound className="h-4 w-4 text-ok" />
            <h3 className="text-[15px] font-semibold">
              Você já preencheu seus dados antes do sorteio
            </h3>
          </div>
          <p className="text-[13px] text-soft">
            {keyMode === "managed"
              ? "Digite sua senha de login para o navegador abrir seu rascunho localmente e re-criptografar direto para quem te tirou, sem precisar preencher tudo de novo."
              : "Cole ou carregue sua chave privada PEM localmente para abrir seu rascunho e re-criptografar para quem te tirou."}
          </p>

          {keyMode === "managed" ? (
            <Field label="Sua senha de login" error={reencryptError ?? undefined}>
              <input
                type="password"
                value={reencryptPassword}
                onChange={(e) => setReencryptPassword(e.target.value)}
                placeholder="Sua senha"
                required
                className={inputClass}
              />
            </Field>
          ) : (
            <Field
              label="Sua chave privada PEM"
              error={reencryptError ?? undefined}
              right={
                <label className="inline-flex cursor-pointer items-center gap-1.5 font-mono text-[11px] text-soft hover:text-ink">
                  <Upload className="h-3 w-3" />
                  Carregar .pem
                  <input
                    type="file"
                    accept=".pem,.key,.txt"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (file) setReencryptPem(await file.text());
                    }}
                  />
                </label>
              }
            >
              <textarea
                rows={4}
                value={reencryptPem}
                onChange={(e) => setReencryptPem(e.target.value)}
                placeholder={"-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----"}
                required
                className={`${textareaClass} font-mono text-[11px]`}
              />
            </Field>
          )}

          <Button
            type="submit"
            variant="primary"
            disabled={
              reencryptBusy ||
              (keyMode === "managed" ? !reencryptPassword : !reencryptPem.trim())
            }
          >
            {reencryptBusy
              ? "Re-criptografando..."
              : "Confirmar e enviar meu rascunho agora"}
          </Button>
        </form>
      ) : null}

      {alreadySubmitted ? (
        <div className="rounded-xl border border-line bg-surface/60 px-4 py-3 text-[13px] text-soft">
          {mode === "draft" ? (
            <>
              Rascunho criptografado salvo
              {profileUpdatedAt
                ? ` em ${new Date(profileUpdatedAt).toLocaleString("pt-BR")}`
                : ""}
              . Você pode editar e salvar novamente quando quiser antes do sorteio.
            </>
          ) : (
            <>
              Seus dados já foram salvos criptografados para quem te tirou
              {profileUpdatedAt
                ? ` em ${new Date(profileUpdatedAt).toLocaleString("pt-BR")}`
                : ""}
              . Para corrigir algum campo, basta preencher novamente e salvar por cima.
            </>
          )}
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className={`${cardClass} space-y-6 p-6`}>
        <div className="space-y-4">
          <p className="type-label text-soft">Endereço de entrega</p>

          <Field
            label="CEP"
            error={fieldErrors.cep}
            hint={
              cepStatus.state === "not_found"
                ? undefined
                : cepStatus.text ?? "Digite os 8 números para preencher rua, bairro, cidade e UF."
            }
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
            <div className="flex gap-2">
              <div className="relative flex-1">
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="postal-code"
                  value={cep}
                  onChange={(e) => {
                    const formatted = formatCep(e.target.value);
                    setCep(formatted);
                    const digits = formatted.replace(/\D/g, "");
                    if (digits.length === 8) {
                      void lookupCep(formatted);
                    } else {
                      lastFetchedCepRef.current = "";
                      setCepStatus({ state: "idle" });
                    }
                  }}
                  onBlur={() => {
                    if (cep.replace(/\D/g, "").length === 8) {
                      void lookupCep(cep);
                    }
                  }}
                  placeholder="Ex.: 05410-001"
                  className={`${inputClass} font-mono`}
                />
              </div>
              <Button
                type="button"
                variant="secondary"
                disabled={cep.replace(/\D/g, "").length !== 8 || cepStatus.state === "loading"}
                onClick={() => void lookupCep(cep, true)}
              >
                <Search className="h-4 w-4" />
                {cepStatus.state === "loading" ? "Buscando..." : "Buscar"}
              </Button>
            </div>
            {cepStatus.state === "not_found" && cepStatus.text ? (
              <p className="mt-1.5 text-[12px] text-warn">{cepStatus.text}</p>
            ) : null}
          </Field>

          <Field label="Rua / Avenida" error={fieldErrors.rua}>
            <input
              type="text"
              autoComplete="street-address"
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
                  ref={numeroInputRef}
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
            {mode === "draft"
              ? "Rascunho criptografado salvo! Após o sorteio, será entregue ao seu amigo secreto."
              : "Dados criptografados com sucesso e salvos para quem tirou você."}
          </div>
        ) : null}

        <div className="flex justify-end">
          <Button type="submit" variant="primary" size="lg" disabled={saving}>
            {saving
              ? "Criptografando e salvando..."
              : mode === "draft"
                ? alreadySubmitted
                  ? "Atualizar rascunho criptografado"
                  : "Salvar rascunho criptografado"
                : alreadySubmitted
                  ? "Atualizar dados criptografados"
                  : "Criptografar e salvar"}
          </Button>
        </div>
      </form>
    </div>
  );
}
