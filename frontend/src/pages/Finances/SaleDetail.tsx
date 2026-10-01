import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import toast from "react-hot-toast";
import { ArrowLeft, ArrowSquareOut, Calculator, MapPin, Package, User, Warning } from "@phosphor-icons/react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { StatusVenda, VendaDetalheModel } from "@/model/vendaModel";

const STATUS_LABEL: Record<StatusVenda, string> = { pago: "Pago", cancelado: "Cancelado" };
const STATUS_CLASS: Record<StatusVenda, string> = {
  pago: "bg-primary/15 text-primary",
  cancelado: "bg-destructive/15 text-destructive",
};

const formatarPreco = (valor: number) =>
  valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const formatarData = (valor: string) =>
  new Date(valor).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });

export default function SaleDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const [venda, setVenda] = useState<VendaDetalheModel | null>(null);
  const [carregando, setCarregando] = useState(true);

  useEffect(() => {
    carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  async function carregar() {
    try {
      setCarregando(true);
      const res = await fetch(`/api/vendas/${id}`, { credentials: "include" });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Venda não encontrada.");
        navigate("/financeiro");
        return;
      }
      setVenda(data as VendaDetalheModel);
    } catch {
      toast.error("Erro ao carregar venda.");
      navigate("/financeiro");
    } finally {
      setCarregando(false);
    }
  }

  if (carregando) {
    return (
      <div className="px-4 py-6 md:p-8 flex-1 w-full mx-auto max-w-7xl">
        <div className="flex items-center justify-center h-40 text-muted-foreground text-sm">
          Carregando venda...
        </div>
      </div>
    );
  }

  if (!venda) return null;

  const valorTotal = venda.itens.reduce((s, i) => s + i.valor_venda_item * i.quantidade_venda_item, 0);
  const totalUnidades = venda.itens.reduce((s, i) => s + i.quantidade_venda_item, 0);
  const nomeComprador = venda.nome_comprador_venda || venda.apelido_comprador_venda;

  return (
    <div className="px-4 py-6 md:p-8 pb-24 md:pb-8 flex-1 w-full mx-auto max-w-7xl">
      <header className="mb-6 md:mb-8 flex items-center gap-4">
        <Button variant="outline" size="icon" className="rounded-xl h-10 w-10 flex-shrink-0" onClick={() => navigate("/financeiro")}>
          <ArrowLeft size={18} />
        </Button>
        <div className="flex items-center gap-3">
          <div>
            <p className="text-lg font-semibold text-foreground">Pedido {venda.cod_venda}</p>
            <p className="text-sm text-muted-foreground mt-0.5">{formatarData(venda.data_venda)}</p>
          </div>
          <Badge className={STATUS_CLASS[venda.status_venda]}>{STATUS_LABEL[venda.status_venda]}</Badge>
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            <div className="bg-card rounded-xl border border-border p-4">
              <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide mb-1">Valor total</p>
              <p className="text-2xl font-bold text-foreground">{formatarPreco(valorTotal)}</p>
            </div>
            <div className="bg-card rounded-xl border border-border p-4">
              <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide mb-1">Produtos diferentes</p>
              <p className="text-2xl font-bold text-foreground">{venda.itens.length}</p>
            </div>
            <div className="bg-card rounded-xl border border-border p-4 col-span-2 sm:col-span-1">
              <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide mb-1">Unidades</p>
              <p className="text-2xl font-bold text-foreground">{totalUnidades}</p>
            </div>
          </div>

          <div className="bg-card rounded-xl border border-border overflow-hidden">
            <div className="px-4 py-3 border-b border-border bg-muted/40">
              <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
                <Package size={15} className="text-muted-foreground" />
                Itens vendidos
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[680px]">
                <thead className="bg-muted/50 border-b border-border">
                  <tr>
                    <th className="px-4 py-3 text-xs font-bold text-muted-foreground uppercase tracking-wider">Produto</th>
                    <th className="px-4 py-3 text-xs font-bold text-muted-foreground uppercase tracking-wider">Anúncio</th>
                    <th className="px-4 py-3 text-xs font-bold text-muted-foreground uppercase tracking-wider text-center">Qtd.</th>
                    <th className="px-4 py-3 text-xs font-bold text-muted-foreground uppercase tracking-wider text-right">Valor unit.</th>
                    <th className="px-4 py-3 text-xs font-bold text-muted-foreground uppercase tracking-wider text-right">Subtotal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {venda.itens.map((item) => (
                    <tr key={item.id_venda_item} className="hover:bg-muted/50 transition-colors align-top">
                      <td className="px-4 py-3">
                        {item.id_produto ? (
                          <Link
                            to={`/produtos/view/${item.id_produto}`}
                            className="text-sm font-medium text-foreground hover:text-primary hover:underline break-words"
                          >
                            {item.nome_produto ?? `Produto #${item.id_produto}`}
                          </Link>
                        ) : (
                          <p className="text-sm font-medium text-foreground break-words">{item.titulo_anuncio}</p>
                        )}
                        {item.sku_produto && item.id_produto && (
                          <Link
                            to={`/produtos/view/${item.id_produto}`}
                            className="block text-[11px] text-muted-foreground font-mono mt-0.5 hover:text-primary hover:underline w-fit"
                          >
                            {item.sku_produto}
                          </Link>
                        )}
                        {!item.id_produto && (
                          <p className="text-[10px] text-muted-foreground/70 mt-0.5">Sem vínculo com produto do sistema</p>
                        )}
                        {item.custo_venda_item === null && (
                          <p className="text-[11px] text-warning-foreground mt-0.5 flex items-center gap-1">
                            <Warning size={11} /> Sem custo cadastrado
                          </p>
                        )}
                        {/* Custo sem produto vinculado só pode ter vindo de uma regra aplicada no
                            Financeiro: a baixa automática só grava custo quando existe produto com
                            custo cadastrado. Marcar evita ler como medido o que foi arbitrado. */}
                        {item.custo_venda_item !== null && !item.id_produto && (
                          <p className="text-[11px] text-muted-foreground mt-0.5 flex items-center gap-1">
                            <Calculator size={11} /> Custo estimado por regra
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <Link
                          to={`/anuncios/editar/${item.id_anuncio}`}
                          className="flex items-start gap-1 text-[11px] text-muted-foreground hover:text-primary hover:underline"
                        >
                          <span className="font-mono break-words">{item.codigo_anuncio_item}</span>
                          <ArrowSquareOut size={10} className="shrink-0 mt-0.5" />
                        </Link>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span className="text-sm font-semibold text-foreground">{item.quantidade_venda_item}</span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span className="text-sm text-foreground">{formatarPreco(item.valor_venda_item)}</span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span className="text-sm font-semibold text-foreground">
                          {formatarPreco(item.valor_venda_item * item.quantidade_venda_item)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="space-y-6">
          <div className="bg-card rounded-xl border border-border overflow-hidden">
            <div className="px-4 py-3 border-b border-border bg-muted/40">
              <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
                <User size={15} className="text-muted-foreground" />
                Comprador
              </h2>
            </div>
            <div className="divide-y divide-border">
              <div className="px-4 py-3">
                <span className="text-sm text-muted-foreground block mb-1">Nome</span>
                <p className="text-sm font-medium text-foreground">{nomeComprador ?? "Não informado pelo Mercado Livre"}</p>
                {venda.nome_comprador_venda && venda.apelido_comprador_venda && (
                  <p className="text-[11px] text-muted-foreground mt-0.5">@{venda.apelido_comprador_venda}</p>
                )}
              </div>
            </div>
          </div>

          <div className="bg-card rounded-xl border border-border overflow-hidden">
            <div className="px-4 py-3 border-b border-border bg-muted/40">
              <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
                <MapPin size={15} className="text-muted-foreground" />
                Entrega
              </h2>
            </div>
            <div className="px-4 py-3">
              <p className="text-sm font-medium text-foreground">
                {venda.cidade_venda && venda.estado_venda ? `${venda.cidade_venda}/${venda.estado_venda}` : "Endereço não disponível"}
              </p>
            </div>
          </div>

          <div className="bg-card rounded-xl border border-border px-4 py-3">
            <p className="text-[11px] text-muted-foreground mb-1">ID interno</p>
            <p className="font-mono text-sm text-foreground">#{venda.id_venda}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
