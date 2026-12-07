// Itens do menu da área real (components/conta/shell-conta.tsx): o link de
// cada área, com ícone, marca de página atual e contador de pendentes, e as
// classes de item ativo e inativo.
import Link from "next/link";
import {
  Archive,
  ArrowLeftRight,
  Banknote,
  CalendarCheck,
  CalendarDays,
  CircleDollarSign,
  ClipboardCheck,
  ClipboardList,
  Contact,
  FolderTree,
  HandCoins,
  Inbox,
  KeyRound,
  LayoutDashboard,
  Package,
  ReceiptText,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import clsx from "clsx";
import type { ItemNavegacaoConta } from "@/lib/conta/navegacao";
import {
  ROTA_AGENDA,
  ROTA_CLIENTES,
  ROTA_COMISSOES,
  ROTA_CONFIGURACOES,
  ROTA_EQUIPE,
  ROTA_ESTOQUE_CATEGORIAS,
  ROTA_ESTOQUE_CONFERENCIA,
  ROTA_ESTOQUE_MOVIMENTACOES,
  ROTA_ESTOQUE_PRODUTOS,
  ROTA_INICIO,
  ROTA_MINHA_AGENDA,
  ROTA_PROFISSIONAIS,
  ROTA_RECEBIMENTOS,
  ROTA_SERVICOS,
  ROTA_SOLICITACOES,
  ROTA_VENDAS,
  ROTA_BALCAO,
  ROTA_VENDA_DIGITADA,
  ROTA_MEU_CAIXA,
  ROTA_CAIXAS,
  ROTA_A_RECEBER,
} from "@/lib/conta/rotas";

export const ICONE_POR_HREF: Record<string, LucideIcon> = {
  [ROTA_INICIO]: LayoutDashboard,
  [ROTA_AGENDA]: CalendarDays,
  [ROTA_CLIENTES]: Contact,
  [ROTA_SERVICOS]: ClipboardList,
  [ROTA_PROFISSIONAIS]: Users,
  [ROTA_EQUIPE]: KeyRound,
  [ROTA_COMISSOES]: HandCoins,
  [ROTA_CONFIGURACOES]: Settings,
  [ROTA_MINHA_AGENDA]: CalendarCheck,
  [ROTA_ESTOQUE_PRODUTOS]: Package,
  [ROTA_ESTOQUE_CATEGORIAS]: FolderTree,
  [ROTA_ESTOQUE_MOVIMENTACOES]: ArrowLeftRight,
  [ROTA_ESTOQUE_CONFERENCIA]: ClipboardCheck,
  [ROTA_SOLICITACOES]: Inbox,
  [ROTA_RECEBIMENTOS]: Wallet,
  [ROTA_VENDAS]: ShoppingBag,
  [ROTA_BALCAO]: ShoppingCart,
  [ROTA_VENDA_DIGITADA]: ReceiptText,
  [ROTA_MEU_CAIXA]: Banknote,
  [ROTA_CAIXAS]: Archive,
  [ROTA_A_RECEBER]: CircleDollarSign,
};

/** `<li>` de cada área. No celular, uma coluna da faixa que rola na
 * horizontal, com a largura do rótulo (mínimo 4,5rem; o rótulo quebra só
 * entre palavras, em até duas linhas, ver `LinkNavegacao`); com poucas
 * áreas, elas dividem a largura. No computador, uma linha do menu lateral. */
export const CLASSE_ITEM_DA_FAIXA = "min-w-[4.5rem] flex-[1_0_auto] snap-start md:min-w-0 md:flex-none";

export const CLASSE_ITEM = clsx(
  "flex h-full min-h-14 flex-col items-center justify-center gap-0.5 px-1.5 py-1.5 text-center text-[11px] leading-tight font-medium tracking-tight md:tracking-normal",
  "md:h-auto md:min-h-11 md:py-0 md:flex-row md:justify-start md:gap-3 md:rounded-[var(--radius-control)] md:px-3 md:text-left md:text-sm",
  "focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-chrome-focus",
);
// Fundo + sombra interna, não borda: a regra global `* { border-color }` de
// globals.css venceria uma cor de borda utilitária.
export const CLASSE_ATIVO =
  "bg-chrome-selected font-semibold text-chrome-ink shadow-[inset_0_3px_0_var(--color-chrome-marker)] md:shadow-[inset_3px_0_0_var(--color-chrome-marker)]";
export const CLASSE_INATIVO = "text-chrome-ink-soft hover:bg-chrome-hover hover:text-chrome-ink";
/** Item em lista: linha inteira, ícone à esquerda, texto legível. */
const CLASSE_ITEM_EM_LISTA =
  "flex min-h-12 items-center gap-3 rounded-[var(--radius-control)] px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-chrome-focus";

/** Contador de pendentes ao lado do rótulo. Só aparece com número
 * positivo vindo do servidor; o texto oculto diz o que o número significa. */
function Contador({ total, naBarra }: { total: number | null | undefined; naBarra: boolean }) {
  if (!total) return null;
  return (
    <span
      data-testid="contador-solicitacoes"
      className={clsx(
        "inline-flex min-w-5 items-center justify-center rounded-full bg-[var(--color-accent)] px-1.5 text-[11px] leading-5 font-semibold text-on-accent",
        // Na barra do celular, por cima do ícone (o rótulo continua inteiro).
        naBarra ? "absolute top-1 left-[calc(50%+4px)] md:static md:ml-auto" : "ml-auto",
      )}
    >
      {total > 99 ? "99+" : total}
      <span className="sr-only"> {total === 1 ? "solicitação pendente" : "solicitações pendentes"}</span>
    </span>
  );
}

export function LinkNavegacao({
  item,
  ativo,
  emLista = false,
  contador,
  className,
}: {
  item: ItemNavegacaoConta;
  ativo: boolean;
  emLista?: boolean;
  contador?: number | null;
  /** Classes extras (ex.: espaço para o botão do submenu de Configurações). */
  className?: string;
}) {
  const Icone = ICONE_POR_HREF[item.href] ?? LayoutDashboard;
  return (
    <Link
      href={item.href}
      aria-current={ativo ? "page" : undefined}
      className={clsx(
        emLista ? CLASSE_ITEM_EM_LISTA : clsx(CLASSE_ITEM, "relative"),
        ativo ? (emLista ? "bg-chrome-selected font-semibold text-chrome-ink" : CLASSE_ATIVO) : CLASSE_INATIVO,
        className,
      )}
    >
      <Icone size={20} aria-hidden="true" className="shrink-0 md:size-[18px]" />
      <span className={emLista ? undefined : "line-clamp-2 max-w-[6rem] hyphens-none md:block md:w-auto md:max-w-none md:truncate"}>{item.rotulo}</span>
      <Contador total={contador} naBarra={!emLista} />
    </Link>
  );
}
