export type EventPhase = "open" | "drawn";
export type KeyMode = "managed" | "byok";
export type ChatSenderRole = "giver" | "receiver";
export type ChatChannel = "target" | "santa";
export type ChatRiskLevel = "low" | "medium" | "high";
export type GiftSentStatus = "none" | "choosing" | "bought" | "sent";

export interface EncryptedPrivateKeyBlob {
  v: 1;
  kdf: "PBKDF2-SHA256";
  iterations: number;
  iv: string; // base64 12 bytes
  ciphertext: string; // base64 AES-256-GCM ciphertext + tag
}

export interface EncryptedEnvelope {
  v: 1;
  alg: "RSA-OAEP-256+AES-256-GCM";
  recipientFingerprint: string;
  encryptedKey: string; // base64 RSA-OAEP-SHA256 encrypted 32-byte AES key
  iv: string; // base64 12-byte AES-GCM IV
  ciphertext: string; // base64 AES-256-GCM ciphertext + 16-byte tag
}

export interface ShippingProfilePayload {
  cep: string;
  rua: string;
  numero: string;
  semNumero: boolean;
  complemento: string;
  bairro: string;
  cidade: string;
  uf: string;
  referencia: string;
  nomeCompleto: string;
  tamanhoRoupa: string;
  tamanhoCalcado: string;
  observacaoEnvio: string;
  updatedAt: string;
}

export interface PublicParticipant {
  id: string;
  username: string;
  keyMode: KeyMode;
  hasDraftProfile: boolean;
  hasSubmittedProfile: boolean;
  giftSentStatus: GiftSentStatus;
  giftReceived: boolean;
  createdAt: string;
}

export interface TargetInfo {
  id: string;
  username: string;
  hasSubmittedProfile: boolean;
  encryptedProfile: EncryptedEnvelope | null;
  profileUpdatedAt: string | null;
}

export interface MeResponse {
  user: {
    id: string;
    username: string;
    keyMode: KeyMode;
    publicKeyPem: string;
    publicKeyFingerprint: string;
    keyWrapSalt: string;
    encryptedPrivateKey: EncryptedPrivateKeyBlob | null;
    draftEncryptedProfile: EncryptedEnvelope | null;
    draftUpdatedAt: string | null;
    hasSubmittedProfile: boolean;
    needsProfileReencrypt: boolean;
    profileUpdatedAt: string | null;
    giftSentStatus: GiftSentStatus;
    giftReceived: boolean;
  };
  phase: EventPhase;
  drawnAt: string | null;
  countdownAt: string | null;
  revealAt: string | null;
  participants: PublicParticipant[];
  target: TargetInfo | null;
  secretSantaPublicKeyPem: string | null;
  secretSantaKeyFingerprint: string | null;
}

export interface ChatMessageDto {
  id: string;
  senderRole: ChatSenderRole;
  isMine: boolean;
  body: string;
  createdAt: string;
}

export interface ChatAnonymizeResponse {
  original: string;
  rewritten: string;
  riskLevel: ChatRiskLevel;
  warnings: string[];
}

export interface BuildMeta {
  commit: string | null;
  builtAt: string | null;
}
