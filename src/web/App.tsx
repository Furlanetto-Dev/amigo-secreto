import { useCallback, useEffect, useState } from "react";
import { Download, LogOut, RefreshCw, ShieldCheck, Users } from "lucide-react";
import { importKeyWrapKeyBase64, unwrapPrivateKeyPem } from "@/shared/crypto";
import type { BuildMeta, EventPhase, MeResponse } from "@/shared/types";
import { AdminPage } from "@/web/components/AdminPage";
import { AnonymousChat } from "@/web/components/AnonymousChat";
import { AuthScreen } from "@/web/components/AuthScreen";
import { GateScreen } from "@/web/components/GateScreen";
import { ShippingForm } from "@/web/components/ShippingForm";
import { TargetView } from "@/web/components/TargetView";
import {
  AuditModal,
  Avatar,
  Badge,
  Button,
  cardClass,
  Logo,
  Segmented,
} from "@/web/components/ui";
import {
  api,
  ApiError,
  clearSessionWrapKey,
  loadSessionWrapKey,
} from "@/web/lib/api";

type DashboardTab = "target" | "shipping" | "chat";

export function App() {
  const [route, setRoute] = useState<string>(() => window.location.pathname);
  const [loading, setLoading] = useState(true);
  const [gateUnlocked, setGateUnlocked] = useState(false);
  const [phase, setPhase] = useState<EventPhase>("open");
  const [me, setMe] = useState<MeResponse | null>(null);
  const [buildMeta, setBuildMeta] = useState<BuildMeta>({ commit: null, builtAt: null });
  const [auditOpen, setAuditOpen] = useState(false);
  const [tab, setTab] = useState<DashboardTab>("target");
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    const onPop = () => setRoute(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  function navigate(path: string) {
    if (window.location.pathname !== path) {
      window.history.pushState(null, "", path);
      setRoute(path);
    }
  }

  const refreshState = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    try {
      const [status, meta] = await Promise.all([
        api.getStatus(),
        api.getBuildMeta().catch(() => ({ commit: null, builtAt: null })),
      ]);
      setBuildMeta(meta);
      setGateUnlocked(status.gateUnlocked);
      setPhase(status.phase);

      if (status.gateUnlocked && status.authenticated) {
        const meData = await api.getMe();
        setMe(meData);
        setPhase(meData.phase);
      } else {
        setMe(null);
      }
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setMe(null);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (route !== "/admin") {
      void refreshState(false);
    } else {
      setLoading(false);
    }
  }, [route, refreshState]);

  async function handleLogout() {
    clearSessionWrapKey();
    await api.logout();
    setMe(null);
    await refreshState(false);
  }

  async function handleDownloadKeyBackup() {
    if (!me || me.user.keyMode !== "managed" || !me.user.encryptedPrivateKey) return;
    const wrapB64 = loadSessionWrapKey();
    if (!wrapB64) return;
    try {
      const wrapKey = await importKeyWrapKeyBase64(wrapB64);
      const pem = await unwrapPrivateKeyPem(me.user.encryptedPrivateKey, wrapKey);
      const blob = new Blob([pem], { type: "application/x-pem-file" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `hype-secreto-${me.user.username.toLowerCase().replace(/\s+/g, "-")}-privada.pem`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      // ignora se a chave não estiver destrancada na sessão
    }
  }

  if (route === "/admin") {
    return <AdminPage onBack={() => navigate("/")} />;
  }

  if (loading) {
    return (
      <div className="flex min-h-dvh items-center justify-center text-[14px] text-soft">
        Carregando...
      </div>
    );
  }

  if (!gateUnlocked) {
    return <GateScreen onUnlocked={() => void refreshState(false)} />;
  }

  if (!me) {
    return <AuthScreen phase={phase} onAuthenticated={() => void refreshState(false)} />;
  }

  const canDownloadBackup =
    me.user.keyMode === "managed" && Boolean(loadSessionWrapKey()) && Boolean(me.user.encryptedPrivateKey);

  return (
    <div className="min-h-dvh pb-16">
      <header className="sticky top-0 z-30 border-b border-line bg-canvas/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div className="flex items-center gap-3">
            <Logo size="md" />
            <button
              type="button"
              onClick={() => setAuditOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-line-hi bg-surface px-2.5 py-1 font-mono text-[11px] text-soft transition-colors hover:border-soft/50 hover:text-ink"
              title="Detalhes de criptografia e commit de auditoria"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-ok" />
              <span>E2EE</span>
              {buildMeta.commit ? <span className="text-faint">· {buildMeta.commit}</span> : null}
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="flex items-center gap-2 rounded-full border border-line bg-panel py-1 pr-3 pl-1">
              <Avatar name={me.user.username} seed={me.user.id} size="sm" />
              <span className="text-[13px] font-semibold text-ink">{me.user.username}</span>
            </div>

            <Button
              variant="ghost"
              size="sm"
              aria-label="Atualizar"
              onClick={() => void refreshState(true)}
              disabled={refreshing}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`} />
            </Button>

            <Button variant="secondary" size="sm" onClick={() => void handleLogout()}>
              <LogOut className="h-3.5 w-3.5" />
              Sair
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-6 px-4 pt-6">
        {me.phase === "open" ? (
          <div className="space-y-6 animate-fade-in">
            <div className={`${cardClass} space-y-4 p-6`}>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1.5">
                  <Badge tone="warn">Fase 1 · Aguardando sorteio</Badge>
                  <h1 className="type-heading text-ink">Sua chave está pronta</h1>
                  <p className="max-w-xl text-[14px] text-soft">
                    Assim que todo mundo criar conta e o sorteio rodar, você vai ver quem tirou e
                    poderá preencher seu endereço criptografado para quem te tirou.
                  </p>
                </div>
                {canDownloadBackup ? (
                  <Button variant="secondary" size="sm" onClick={() => void handleDownloadKeyBackup()}>
                    <Download className="h-3.5 w-3.5" />
                    Backup da chave (.pem)
                  </Button>
                ) : null}
              </div>

              <div className="rounded-lg border border-line bg-surface/60 px-4 py-3 font-mono text-[12px] text-soft">
                Sua chave pública ({me.user.keyMode === "byok" ? "própria" : "automática"}):{" "}
                <span className="text-ink">{me.user.publicKeyFingerprint}</span>
              </div>
            </div>

            <div className={`${cardClass} overflow-hidden`}>
              <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
                <span className="inline-flex items-center gap-2 type-label text-soft">
                  <Users className="h-3.5 w-3.5" />
                  Participantes cadastrados
                </span>
                <span className="font-mono text-[11px] text-soft">
                  {me.participants.length} {me.participants.length === 1 ? "pessoa" : "pessoas"}
                </span>
              </div>

              <ul className="divide-y divide-line">
                {me.participants.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 px-5 py-3">
                    <div className="flex items-center gap-3">
                      <Avatar name={p.username} seed={p.id} size="sm" />
                      <span className="text-[14px] font-semibold text-ink">
                        {p.username}
                        {p.id === me.user.id ? (
                          <span className="ml-2 font-mono text-[11px] font-normal text-soft">
                            (você)
                          </span>
                        ) : null}
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-soft">
                      {p.publicKeyFingerprint}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Segmented
                value={tab}
                onChange={setTab}
                options={[
                  {
                    value: "target",
                    label: "Quem eu tirei",
                    badge: me.target?.hasSubmittedProfile ? "OK" : undefined,
                  },
                  {
                    value: "shipping",
                    label: "Meus dados",
                    badge: me.user.hasSubmittedProfile ? "OK" : "!",
                  },
                  {
                    value: "chat",
                    label: "Chat anônimo",
                  },
                ]}
              />

              {canDownloadBackup ? (
                <Button variant="ghost" size="sm" onClick={() => void handleDownloadKeyBackup()}>
                  <Download className="h-3.5 w-3.5" />
                  Backup .pem
                </Button>
              ) : null}
            </div>

            {tab === "target" ? <TargetView me={me} /> : null}

            {tab === "shipping" &&
            me.secretSantaPublicKeyPem &&
            me.secretSantaKeyFingerprint ? (
              <ShippingForm
                recipientPublicKeyPem={me.secretSantaPublicKeyPem}
                recipientFingerprint={me.secretSantaKeyFingerprint}
                alreadySubmitted={me.user.hasSubmittedProfile}
                profileUpdatedAt={me.user.profileUpdatedAt}
                onSaved={() => void refreshState(true)}
              />
            ) : null}

            {tab === "chat" && me.target ? (
              <AnonymousChat targetUsername={me.target.username} />
            ) : null}
          </div>
        )}
      </main>

      <AuditModal open={auditOpen} onClose={() => setAuditOpen(false)} buildMeta={buildMeta} />
    </div>
  );
}
