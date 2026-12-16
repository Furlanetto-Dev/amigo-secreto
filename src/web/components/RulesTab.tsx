import {
  CalendarClock,
  Gift,
  HeartHandshake,
  MessageSquareWarning,
  PackageOpen,
  ShoppingBag,
  Wallet,
} from "lucide-react";
import { Badge, cardClass } from "@/web/components/ui";

export function RulesTab({ revealAt }: { revealAt: string | null }) {
  const formattedReveal = revealAt
    ? new Date(revealAt).toLocaleString("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : null;

  const rules = [
    {
      icon: Wallet,
      label: "Valor do presente",
      title: "Mínimo de R$ 50,00 (fora o frete)",
      description:
        "O valor mínimo do produto é R$ 50,00 sem contar o frete. Acima disso o valor é livre, sem teto máximo.",
    },
    {
      icon: ShoppingBag,
      label: "Onde comprar",
      title: "Apenas Mercado Livre",
      description:
        "Todos os presentes devem ser comprados pelo Mercado Livre para facilitar frete, rastreio e entrega no endereço informado.",
    },
    {
      icon: Gift,
      label: "Tipo de presente",
      title: "Somente produto físico",
      description:
        "Não vale vale-presente, gift card ou Pix. O presente precisa ser um item físico enviado para o endereço do seu amigo secreto.",
    },
    {
      icon: CalendarClock,
      label: "Prazo de envio",
      title: "Máximo de 2 dias após o sorteio",
      description:
        "Após o sorteio e o preenchimento do endereço, você tem até 2 dias para comprar e despachar o presente para garantir que chegue a tempo.",
    },
    {
      icon: PackageOpen,
      label: "Quando abrir",
      title: "Abrir somente no dia do amigo secreto",
      description: formattedReveal
        ? `Se o pacote chegar antes, guarde fechado para abrir junto com o grupo no dia do amigo secreto (${formattedReveal}).`
        : "Se o pacote chegar antes, guarde fechado para abrir junto com o grupo no dia do amigo secreto.",
    },
    {
      icon: MessageSquareWarning,
      label: "Sigilo e chat anônimo",
      title: "Não se entregue no pacote nem na escrita",
      description:
        "Não coloque seu nome ou recado assinado na entrega do Mercado Livre. Se precisar tirar alguma dúvida, use o Chat anônimo tomando cuidado com gírias, emojis e jeito de escrever.",
    },
    {
      icon: HeartHandshake,
      label: "Convivência",
      title: "Bom senso",
      description:
        "Escolha algo legal, útil ou divertido dentro do bom senso do grupo.",
    },
  ];

  return (
    <div className="space-y-4 animate-fade-in">
      <div className={`${cardClass} flex flex-wrap items-center justify-between gap-3 p-6`}>
        <div className="space-y-1">
          <p className="type-label text-soft">Combinados do grupo</p>
          <h1 className="type-heading text-ink">
            Regras do Hype <span className="type-accent font-normal text-[33px]">Secreto</span>
          </h1>
        </div>
        {formattedReveal ? (
          <Badge tone="ok">Dia do amigo secreto: {formattedReveal}</Badge>
        ) : null}
      </div>

      <div className="grid gap-3.5 sm:grid-cols-2">
        {rules.map((rule) => {
          const Icon = rule.icon;
          return (
            <div key={rule.label} className={`${cardClass} space-y-2.5 p-5`}>
              <div className="flex items-center gap-2 text-soft">
                <Icon className="h-4 w-4 text-secreto" />
                <span className="type-label">{rule.label}</span>
              </div>
              <h2 className="text-[16px] font-semibold text-ink">{rule.title}</h2>
              <p className="text-[13px] leading-relaxed text-soft">{rule.description}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
