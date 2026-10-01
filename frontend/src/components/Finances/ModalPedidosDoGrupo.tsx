import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowSquareOut, Receipt } from "@phosphor-icons/react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { VendaDetalheModel } from "@/model/vendaModel";

// Os pedidos por trás de uma linha da tabela de desempenho. A tabela responde "quanto este produto
// faturou"; a pergunta seguinte é sempre "em quais pedidos?" — e até aqui ela obrigava a ir à aba
// Vendas e procurar de novo pelo nome.
//
// A lista é o passo intermediário, não um desvio: um produto costuma ter muitos pedidos, então
// abrir direto o primeiro seria escolher pelo usuário. Daqui cada pedido leva ao próprio detalhe.

export type FiltroPedidos = {
  id_produto?: number;
  id_familia?: number;
  id_anuncio?: number;
  data_de?: string;
  data_ate?: string;
};

type Props = {
  aberto: boolean;
  onOpenChange: (aberto: boolean) => void;
  titulo: string;
  filtro: FiltroPedidos | null;
};

const formatarPreco = (valor: number) =>
  valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const formatarData = (data: string) =>
  new Date(data).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });

const ModalPedidosDoGrupo = ({ aberto, onOpenChange, titulo, filtro }: Props) => {
  const [vendas, setVendas] = useState<VendaDetalheModel[]>([]);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  useEffect(() => {
    if (!aberto || !filtro) return;

    let cancelado = false;
    (async () => {
      setCarregando(true);
      setErro(null);
      try {
        const params = new URLSearchParams();
        for (const [chave, valor] of Object.entries(filtro)) {
          if (valor !== undefined) params.set(chave, String(valor));
        }
        const res = await fetch(`/api/financeiro/vendas?${params}`, { credentials: "include" });
        const dados = await res.json();
        if (!res.ok) throw new Error(dados.error || "Não foi possível carregar os pedidos.");
        if (cancelado) return;
        setVendas(dados.vendas ?? []);
      } catch (err) {
        if (cancelado) return;
        setVendas([]);
        setErro(err instanceof Error ? err.message : "Não foi possível carregar os pedidos.");
      } finally {
        if (!cancelado) setCarregando(false);
      }
    })();

    return () => {
      cancelado = true;
    };
    // O filtro é recriado a cada render do pai; comparar pelos valores evita refazer a busca à toa.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto, JSON.stringify(filtro)]);

  return (
    <Dialog open={aberto} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg rounded-2xl p-0 overflow-hidden gap-0">
        <DialogHeader className="px-6 pt-6 pb-4 border-b border-border">
          <DialogTitle className="text-base font-semibold text-foreground break-words">{titulo}</DialogTitle>
          <p className="text-xs text-muted-foreground">
            {carregando
              ? "Carregando pedidos..."
              : `${vendas.length} pedido(s) pago(s) no período. Clique para ver o pedido.`}
          </p>
        </DialogHeader>

        <div className="px-6 py-3 max-h-96 overflow-y-auto">
          {erro ? (
            <p className="text-sm text-muted-foreground py-6 text-center">{erro}</p>
          ) : carregando ? (
            <p className="text-sm text-muted-foreground py-6 text-center">Carregando...</p>
          ) : vendas.length === 0 ? (
            <p className="text-sm text-muted-foreground py-6 text-center">Nenhum pedido no período.</p>
          ) : (
            <ul className="divide-y divide-border">
              {vendas.map((venda) => (
                <li key={venda.id_venda}>
                  <Link
                    to={`/financeiro/vendas/${venda.id_venda}`}
                    onClick={() => onOpenChange(false)}
                    className="flex items-center justify-between gap-4 py-2.5 group"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-foreground group-hover:text-primary flex items-center gap-1.5">
                        <Receipt size={13} className="shrink-0 text-muted-foreground" />
                        <span className="font-mono truncate">{venda.cod_venda}</span>
                        <ArrowSquareOut size={11} className="shrink-0 opacity-0 group-hover:opacity-100 transition-opacity" />
                      </p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {formatarData(venda.data_venda)}
                        {venda.apelido_comprador_venda ? ` · ${venda.apelido_comprador_venda}` : ""}
                      </p>
                    </div>
                    <p className="text-sm font-semibold text-foreground shrink-0">
                      {formatarPreco(venda.valor_total_venda)}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default ModalPedidosDoGrupo;
