import { useCallback, useEffect, useRef, useState } from "react";
import { Download, LogOut, RefreshCw, ShieldCheck, Trophy } from "lucide-react";
import {
  decryptEnvelope,
  encryptForRecipient,
  importKeyWrapKeyBase64,
  unwrapPrivateKeyPem,
} from "@/shared/crypto";
import type { BuildMeta, EventPhase, MeResponse, ShippingProfilePayload } from "@/shared/types";
import { AdminPage } from "@/web/components/AdminPage";
import { AnonymousChat } from "@/web/components/AnonymousChat";
import { AuthScreen } from "@/web/components/AuthScreen";
import { GateScreen } from "@/web/components/GateScreen";
import { HomeOverview } from "@/web/components/HomeOverview";
import { LiveDrawOverlay } from "@/web/components/LiveDrawOverlay";
import { PitacoTab } from "@/web/components/PitacoTab";
import { ResetPasswordScreen } from "@/web/components/ResetPasswordScreen";
import { RulesTab } from "@/web/components/RulesTab";
import { ShippingForm } from "@/web/components/ShippingForm";
import { TargetView } from "@/web/components/TargetView";
import {
  AuditModal,
  Avatar,
  Button,
  Logo,
  Segmented,
} from "@/web/components/ui";
import {
  api,
  ApiError,
  clearSessionWrapKey,
  loadSessionWrapKey,
} from "@/web/lib/api";
import { clearUserChatDrafts } from "@/web/lib/chatDrafts";

type DashboardTab = "home" | "target" | "shipping" | "chat" | "pitaco" | "rules";

const TAB_STORAGE_KEY = "hype_active_tab";

function isDashboardTab(value: string | null): value is DashboardTab {
  return (
    value === "home" ||
    value === "target" ||
    value === "shipping" ||
    value === "chat" ||
    value === "pitaco" ||
    value === "rules"
  );
}

function readInitialTab(): DashboardTab {
  const param = new URLSearchParams(window.location.search).get("tab");
  if (isDashboardTab(param)) return param;
  try {
    const saved = window.sessionStorage.getItem(TAB_STORAGE_KEY);
    if (isDashboardTab(saved)) return saved;
  } catch {
    // ignora se sessionStorage indisponível
  }
  return "home";
}

export function App() {
  const [route, setRoute] = useState<string>(() => window.location.pathname);
  const [loading, setLoading] = useState(true);
  const [gateUnlocked, setGateUnlocked] = useState(false);
  const [phase, setPhase] = useState<EventPhase>("open");
  const [countdownAt, setCountdownAt] = useState<string | null>(null);
  const [revealAt, setRevealAt] = useState<string | null>(null);
  const [me, setMe] = useState<MeResponse | null>(null);
  const [buildMeta, setBuildMeta] = useState<BuildMeta>({ commit: null, builtAt: null });
  const [auditOpen, setAuditOpen] = useState(false);
  const [tab, setTab] = useState<DashboardTab>(() => readInitialTab());
  const [refreshing, setRefreshing] = useState(false);

  // Estado da animacao ao vivo quando o sorteio roda com o participante conectado
  const [showLiveDraw, setShowLiveDraw] = useState(false);
  const [autoSyncedDraft, setAutoSyncedDraft] = useState(false);
  const prevPhaseRef = useRef<EventPhase | null>(null);
  const lastAutoSyncKeyRef = useRef<string | null>(null);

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

  // Re-criptografa automaticamente o rascunho assim que o sorteio existe ou a chave do destinatario muda
  const tryAutoForwardDraft = useCallback(async (meData: MeResponse): Promise<boolean> => {
    const needsSync = !meData.user.hasSubmittedProfile || meData.user.needsProfileReencrypt;
    if (
      meData.phase !== "drawn" ||
      !needsSync ||
      !meData.user.draftEncryptedProfile ||
      !meData.secretSantaPublicKeyPem ||
      meData.user.keyMode !== "managed" ||
      !meData.user.encryptedPrivateKey
    ) {
      return false;
    }
    const wrapB64 = loadSessionWrapKey();
    if (!wrapB64) return false;
    try {
      const wrapKey = await importKeyWrapKeyBase64(wrapB64);
      const privPem = await unwrapPrivateKeyPem(meData.user.encryptedPrivateKey, wrapKey);
      const payload = await decryptEnvelope<ShippingProfilePayload>(
        meData.user.draftEncryptedProfile,
        privPem,
      );
      const finalEnvelope = await encryptForRecipient(
        { ...payload, updatedAt: new Date().toISOString() },
        meData.secretSantaPublicKeyPem,
      );
      await api.saveEncryptedProfile(finalEnvelope);
      return true;
    } catch {
      return false;
    }
  }, []);

  const refreshState = useCallback(
    async (silent = false) => {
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
        setCountdownAt(status.countdownAt);
        setRevealAt(status.revealAt);

        if (status.gateUnlocked && status.authenticated) {
          let meData = await api.getMe();
          const wasOpen = prevPhaseRef.current === "open";
          prevPhaseRef.current = meData.phase;

          // Tenta entregar/re-sincronizar rascunho automaticamente em segundo plano se a chave ja esta destrancada nesta aba
          const needsSync = !meData.user.hasSubmittedProfile || meData.user.needsProfileReencrypt;
          const syncKey = meData.secretSantaKeyFingerprint ?? "drawn";
          if (
            meData.phase === "drawn" &&
            needsSync &&
            meData.user.draftEncryptedProfile &&
            Boolean(loadSessionWrapKey()) &&
            lastAutoSyncKeyRef.current !== syncKey
          ) {
            lastAutoSyncKeyRef.current = syncKey;
            const wasFirstSubmit = !meData.user.hasSubmittedProfile;
            const forwarded = await tryAutoForwardDraft(meData);
            if (forwarded) {
              if (wasFirstSubmit) {
                setAutoSyncedDraft(true);
              }
              meData = await api.getMe();
            }
          }

          setMe(meData);
          setPhase(meData.phase);
          setCountdownAt(meData.countdownAt);
          setRevealAt(meData.revealAt);

          if (wasOpen && meData.phase === "drawn" && meData.target) {
            setShowLiveDraw(true);
          }
        } else {
          setMe(null);
          prevPhaseRef.current = null;
        }
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          setMe(null);
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [tryAutoForwardDraft],
  );

  const isResetRoute = route.startsWith("/reset/");

  // Mantém a aba atual ao dar F5 (URL ?tab=... + sessionStorage), sem precisar de SPA router
  useEffect(() => {
    try {
      window.sessionStorage.setItem(TAB_STORAGE_KEY, tab);
    } catch {
      // ignora
    }
    if (route === "/admin" || isResetRoute) return;
    const url = new URL(window.location.href);
    if (tab === "home") {
      if (url.searchParams.has("tab")) {
        url.searchParams.delete("tab");
        window.history.replaceState(null, "", url.pathname + url.search + url.hash);
      }
    } else if (url.searchParams.get("tab") !== tab) {
      url.searchParams.set("tab", tab);
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    }
  }, [isResetRoute, route, tab]);

  useEffect(() => {
    if (route !== "/admin" && !isResetRoute) {
      void refreshState(false);
    } else {
      setLoading(false);
    }
  }, [isResetRoute, route, refreshState]);

  // Polling ao vivo enquanto esta na fase 1 ('open'): dispara a animacao assim que o admin clicar em sortear
  useEffect(() => {
    if (route === "/admin" || isResetRoute || !me || me.phase !== "open") return;
    const id = window.setInterval(async () => {
      try {
        const status = await api.getStatus();
        if (status.phase === "drawn") {
          await refreshState(true);
        } else if (status.countdownAt !== countdownAt || status.revealAt !== revealAt) {
          setCountdownAt(status.countdownAt);
          setRevealAt(status.revealAt);
        }
      } catch {
        // ignora erro temporario de rede
      }
    }, 2500);
    return () => window.clearInterval(id);
  }, [countdownAt, me, refreshState, revealAt, route]);

  async function handleLogout() {
    if (me) clearUserChatDrafts(me.user.id);
    clearSessionWrapKey();
    try {
      window.sessionStorage.removeItem(TAB_STORAGE_KEY);
    } catch {
      // ignora
    }
    setTab("home");
    lastAutoSyncKeyRef.current = null;
    prevPhaseRef.current = null;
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
      // ignora
    }
  }

  if (route === "/admin") {
    return <AdminPage onBack={() => navigate("/")} />;
  }

  if (isResetRoute) {
    const resetToken = decodeURIComponent(route.slice("/reset/".length).split("/")[0] ?? "");
    return (
      <ResetPasswordScreen
        token={resetToken}
        onDone={() => {
          navigate("/");
          void refreshState(false);
        }}
        onGoHome={() => {
          navigate("/");
          void refreshState(false);
        }}
      />
    );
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
    return (
      <AuthScreen
        phase={phase}
        countdownAt={countdownAt}
        revealAt={revealAt}
        onAuthenticated={() => void refreshState(false)}
      />
    );
  }

  const canDownloadBackup =
    me.user.keyMode === "managed" &&
    Boolean(loadSessionWrapKey()) &&
    Boolean(me.user.encryptedPrivateKey);

  const openTabs: Array<{ value: DashboardTab; label: string; badge?: string }> = [
    { value: "home", label: "Início" },
    {
      value: "shipping",
      label: "Meus dados",
      badge: me.user.draftEncryptedProfile ? "OK" : undefined,
    },
    { value: "rules", label: "Regras" },
  ];

  const drawnTabs: Array<{ value: DashboardTab; label: string; badge?: string }> = [
    { value: "home", label: "Início" },
    {
      value: "target",
      label: "Quem eu tirei",
      badge: me.target?.hasSubmittedProfile ? "OK" : undefined,
    },
    {
      value: "shipping",
      label: "Meus dados",
      badge: me.user.hasSubmittedProfile && !me.user.needsProfileReencrypt ? "OK" : "!",
    },
    { value: "chat", label: "Chat anônimo" },
    { value: "rules", label: "Regras" },
  ];

  const activeTab: DashboardTab =
    me.phase === "open" && (tab === "target" || tab === "chat" || tab === "pitaco") ? "home" : tab;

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
            {me.phase === "drawn" ? (
              <div className="group relative">
                <button
                  type="button"
                  onClick={() => setTab("pitaco")}
                  className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-full border px-3.5 text-[12px] font-semibold transition-all duration-150 ${
                    activeTab === "pitaco"
                      ? "border-secreto bg-secreto/18 text-secreto"
                      : "border-secreto/40 bg-secreto/10 text-secreto hover:border-secreto hover:bg-secreto hover:text-on-accent"
                  }`}
                >
                  <Trophy className="h-3.5 w-3.5 shrink-0" />
                  <span>Pitaco</span>
                </button>
                <span
                  role="tooltip"
                  className="pointer-events-none absolute top-full left-1/2 z-40 mt-2 -translate-x-1/2 -translate-y-1 whitespace-nowrap rounded-md border border-secreto/35 bg-panel px-2.5 py-1 font-mono text-[11px] font-medium text-secreto opacity-0 shadow-float transition-all duration-150 group-hover:translate-y-0 group-hover:opacity-100"
                >
                  <span
                    className="absolute -top-1 left-1/2 h-2 w-2 -translate-x-1/2 rotate-45 border-t border-l border-secreto/35 bg-panel"
                    aria-hidden="true"
                  />
                  Ganhe dinheiro!
                </span>
              </div>
            ) : null}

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
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Segmented
            value={activeTab === "pitaco" ? ("" as DashboardTab) : activeTab}
            onChange={setTab}
            options={me.phase === "open" ? openTabs : drawnTabs}
          />

          {canDownloadBackup && me.phase === "drawn" ? (
            <Button variant="ghost" size="sm" onClick={() => void handleDownloadKeyBackup()}>
              <Download className="h-3.5 w-3.5" />
              Backup .pem
            </Button>
          ) : null}
        </div>

        {autoSyncedDraft && me.phase === "drawn" ? (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-ok/35 bg-ok/10 px-4 py-3 text-[13px] text-ok">
            <span>
              Seu endereço preenchido antes do sorteio foi re-criptografado automaticamente e
              entregue para quem tirou você.
            </span>
            <button
              type="button"
              onClick={() => setAutoSyncedDraft(false)}
              className="font-mono text-[11px] underline underline-offset-4"
            >
              OK
            </button>
          </div>
        ) : null}

        {activeTab === "home" ? (
          <HomeOverview
            me={me}
            canDownloadBackup={canDownloadBackup}
            onDownloadBackup={() => void handleDownloadKeyBackup()}
            onStatusUpdated={() => void refreshState(true)}
            onGoToTab={(nextTab) => setTab(nextTab)}
          />
        ) : null}

        {activeTab === "target" && me.phase === "drawn" ? (
          <TargetView
            me={me}
            onKeyUnlocked={() => {
              lastAutoSyncKeyRef.current = null;
              void refreshState(true);
            }}
          />
        ) : null}

        {activeTab === "shipping" && me.phase === "open" ? (
          <ShippingForm
            mode="draft"
            ownPublicKeyPem={me.user.publicKeyPem}
            recipientPublicKeyPem={me.user.publicKeyPem}
            recipientFingerprint={me.user.publicKeyFingerprint}
            alreadySubmitted={Boolean(me.user.draftEncryptedProfile)}
            profileUpdatedAt={me.user.draftUpdatedAt}
            draftEnvelope={me.user.draftEncryptedProfile}
            keyMode={me.user.keyMode}
            keyWrapSalt={me.user.keyWrapSalt}
            encryptedPrivateKey={me.user.encryptedPrivateKey}
            onSaved={() => void refreshState(true)}
          />
        ) : null}

        {activeTab === "shipping" &&
        me.phase === "drawn" &&
        me.secretSantaPublicKeyPem &&
        me.secretSantaKeyFingerprint ? (
          <ShippingForm
            mode="final"
            ownPublicKeyPem={me.user.publicKeyPem}
            recipientPublicKeyPem={me.secretSantaPublicKeyPem}
            recipientFingerprint={me.secretSantaKeyFingerprint}
            alreadySubmitted={me.user.hasSubmittedProfile}
            needsReencrypt={me.user.needsProfileReencrypt}
            profileUpdatedAt={me.user.profileUpdatedAt}
            draftEnvelope={me.user.draftEncryptedProfile}
            keyMode={me.user.keyMode}
            keyWrapSalt={me.user.keyWrapSalt}
            encryptedPrivateKey={me.user.encryptedPrivateKey}
            onSaved={() => void refreshState(true)}
          />
        ) : null}

        {activeTab === "chat" && me.phase === "drawn" && me.target ? (
          <AnonymousChat userId={me.user.id} targetUsername={me.target.username} />
        ) : null}

        {activeTab === "pitaco" && me.phase === "drawn" ? <PitacoTab me={me} /> : null}

        {activeTab === "rules" ? <RulesTab revealAt={me.revealAt} /> : null}
      </main>

      {showLiveDraw ? (
        <LiveDrawOverlay
          me={me}
          autoSyncedDraft={autoSyncedDraft}
          onDone={() => {
            setShowLiveDraw(false);
            setTab("target");
          }}
        />
      ) : null}

      <AuditModal open={auditOpen} onClose={() => setAuditOpen(false)} buildMeta={buildMeta} />
    </div>
  );
}
