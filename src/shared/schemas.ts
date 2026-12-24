import { z } from "zod";

export const usernameSchema = z
  .string()
  .trim()
  .min(2, "Use pelo menos 2 caracteres.")
  .max(32, "Use no máximo 32 caracteres.")
  .regex(
    /^[a-zA-Z0-9À-ÿ _.-]+$/,
    "Use apenas letras, números, espaço, ponto, traço ou underline.",
  );

export const encryptedPrivateKeySchema = z.object({
  v: z.literal(1),
  kdf: z.literal("PBKDF2-SHA256"),
  iterations: z.number().int().min(100_000).max(2_000_000),
  iv: z.string().min(12).max(64),
  ciphertext: z.string().min(32).max(32_768),
});

export const encryptedEnvelopeSchema = z.object({
  v: z.literal(1),
  alg: z.literal("RSA-OAEP-256+AES-256-GCM"),
  recipientFingerprint: z.string().min(8).max(128),
  encryptedKey: z.string().min(128).max(4096),
  iv: z.string().min(12).max(64),
  ciphertext: z.string().min(24).max(65_536),
});

export const publicKeyPemSchema = z
  .string()
  .trim()
  .min(200, "Chave pública PEM muito curta.")
  .max(8192, "Chave pública PEM muito grande.")
  .refine(
    (val) =>
      val.includes("-----BEGIN PUBLIC KEY-----") &&
      val.includes("-----END PUBLIC KEY-----"),
    "A chave pública deve estar no formato PEM (-----BEGIN PUBLIC KEY-----).",
  );

export const registerBodySchema = z
  .object({
    username: usernameSchema,
    authVerifier: z.string().min(32).max(256),
    authSalt: z.string().regex(/^[0-9a-f]{32}$/),
    keyWrapSalt: z.string().regex(/^[0-9a-f]{32}$/),
    keyMode: z.enum(["managed", "byok"]),
    publicKeyPem: publicKeyPemSchema,
    encryptedPrivateKey: encryptedPrivateKeySchema.nullable(),
  })
  .superRefine((data, ctx) => {
    if (data.keyMode === "managed" && !data.encryptedPrivateKey) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["encryptedPrivateKey"],
        message: "Chave privada cifrada é obrigatória no modo automático.",
      });
    }
    if (data.keyMode === "byok" && data.encryptedPrivateKey !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["encryptedPrivateKey"],
        message: "No modo chave própria, nenhuma chave privada deve ser enviada ao servidor.",
      });
    }
  });

export const loginChallengeSchema = z.object({
  username: z.string().trim().min(1).max(64),
});

export const loginBodySchema = z.object({
  username: z.string().trim().min(1).max(64),
  authVerifier: z.string().min(32).max(256),
});

export const passwordResetCompleteSchema = z
  .object({
    token: z.string().trim().min(20).max(128),
    authVerifier: z.string().min(32).max(256),
    authSalt: z.string().regex(/^[0-9a-f]{32}$/),
    keyWrapSalt: z.string().regex(/^[0-9a-f]{32}$/),
    keyMode: z.enum(["managed", "byok"]),
    publicKeyPem: publicKeyPemSchema,
    encryptedPrivateKey: encryptedPrivateKeySchema.nullable(),
  })
  .superRefine((data, ctx) => {
    if (data.keyMode === "managed" && !data.encryptedPrivateKey) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["encryptedPrivateKey"],
        message: "Chave privada cifrada é obrigatória no modo automático.",
      });
    }
    if (data.keyMode === "byok" && data.encryptedPrivateKey !== null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["encryptedPrivateKey"],
        message: "No modo chave própria, nenhuma chave privada deve ser enviada ao servidor.",
      });
    }
  });

export const gateUnlockSchema = z.object({
  password: z.string().min(1, "Digite a senha de acesso.").max(1024),
});

export const adminLoginSchema = z.object({
  password: z.string().min(1, "Digite a senha de admin.").max(512),
});

export const adminCountdownSchema = z.object({
  countdownAt: z
    .string()
    .datetime({ offset: true, message: "Data/hora inválida." })
    .nullable()
    .optional(),
  revealAt: z
    .string()
    .datetime({ offset: true, message: "Data/hora inválida." })
    .nullable()
    .optional(),
});

export const giftStatusBodySchema = z.object({
  giftSentStatus: z.enum(["none", "choosing", "bought", "sent"]).optional(),
  giftReceived: z.boolean().optional(),
});

export const chatMessageBodySchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, "Escreva uma mensagem.")
    .max(2000, "Mensagem muito longa (máximo 2000 caracteres)."),
});

export const chatAnonymizeResultSchema = z.object({
  rewritten: z.string().trim().min(1).max(2000),
  riskLevel: z.enum(["low", "medium", "high"]),
  warnings: z.array(z.string().trim().min(1).max(240)).max(5),
});

export const shippingProfileSchema = z
  .object({
    cep: z
      .string()
      .trim()
      .transform((s) => s.replace(/\D/g, ""))
      .refine((s) => s.length === 8, "Informe um CEP válido com 8 dígitos."),
    rua: z.string().trim().min(2, "Informe a rua ou avenida.").max(200),
    numero: z.string().trim().max(32),
    semNumero: z.boolean(),
    complemento: z.string().trim().max(120),
    bairro: z.string().trim().max(120),
    cidade: z.string().trim().max(120),
    uf: z.string().trim().max(2),
    referencia: z
      .string()
      .trim()
      .max(128, "A referência deve ter no máximo 128 caracteres."),
    nomeCompleto: z
      .string()
      .trim()
      .min(3, "Você deve inserir nome e sobrenome.")
      .max(160)
      .refine(
        (v) => v.split(/\s+/).filter(Boolean).length >= 2,
        "Você deve inserir nome e sobrenome.",
      ),
    tamanhoRoupa: z.string().trim().min(1, "Informe o tamanho de roupa.").max(40),
    tamanhoCalcado: z.string().trim().min(1, "Informe o tamanho de calçado.").max(40),
    observacaoEnvio: z.string().trim().max(500),
    updatedAt: z.string().optional(),
  })
  .superRefine((data, ctx) => {
    if (!data.semNumero && data.numero.trim().length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["numero"],
        message: "Informe o número ou marque 'Sem número'.",
      });
    }
  });

export const pitacoGuessesBodySchema = z.object({
  guesses: z.record(z.string().uuid(), z.string().uuid()),
});

export const adminPitacoLockSchema = z.object({
  locked: z.boolean(),
});

export const adminPitacoRevealSchema = z.object({
  revealed: z.boolean(),
  confirm: z.string().optional(),
});

export const adminPitacoPotSchema = z.object({
  potCents: z.number().int().min(0).max(100_000_000).nullable(),
});

export const livepixWebhookBodySchema = z.object({
  userId: z.string().min(1),
  clientId: z.string().min(1),
  event: z.string().min(1),
  resource: z.object({
    id: z.string().min(1),
    reference: z.string().min(1),
    type: z.string().min(1),
  }),
});
