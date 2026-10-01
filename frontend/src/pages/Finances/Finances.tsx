import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { ArrowRight, ArrowSquareOut, ChartLineUp, MagnifyingGlass, Package, PlugsConnected, Receipt, Warning, X } from "@phosphor-icons/react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TableEmptyRow, TableLoadingRow } from "@/components/ui/table-states";
import PaginacaoTabela from "@/components/ui/table-pagination";
import FiltroPeriodo from "@/components/Finances/FiltroPeriodo";
import TabelaDesempenho from "@/components/Finances/TabelaDesempenho";
import ModalCustosAusentes from "@/components/Finances/ModalCustosAusentes";
import { PERIODO_PADRAO, type PeriodoModel } from "@/model/periodoModel";
import { useMercadoLivre } from "@/Context/MercadoLivreContext";
import type { AgrupamentoLucroModel, CompraDetalheModel, ItemCustoAusenteModel, LinhaRankingLucroModel, ResumoFinanceiroModel } from "@/model/financeiroModel";
import type { StatusVenda, VendaDetalheModel } from "@/model/vendaModel";

type Aba = "geral" | "compras" | "vendas";

const ABAS: { chave: Aba; label: string }[] = [
  { chave: "geral", label: "Visão geral" },
  { chave: "compras", label: "Compras" },
  { chave: "vendas", label: "Vendas" },
];

const STATUS_VENDA_LABEL: Record<StatusVenda, string> = {
  pago: "Pago",
  cancelado: "Cancelado",
};

const STATUS_VENDA_CLASS: Record<StatusVenda, string> = {
  pago: "bg-primary/15 text-primary",
  cancelado: "bg-destructive/15 text-destructive",
};

const ORIGEM_COMPRA_LABEL: Record<"NFE" | "MANUAL", string> = {
  NFE: "NF-e",
  MANUAL: "Manual",
};

const formatarPreco = (valor: number) =>
  valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const formatarData = (valor: string) =>
  new Date(valor).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });

const valorVenda = (venda: VendaDetalheModel) =>
  venda.itens.reduce((soma, item) => soma + item.valor_venda_item * item.quantidade_venda_item, 0);

// Quantidade total de peças vendidas nesse pedido — soma de todos os produtos, mesmo quando são
// diferentes entre si (pedido com mais de um item vendido no mesmo carrinho).
const quantidadeTotalVenda = (venda: VendaDetalheModel) =>
  venda.itens.reduce((soma, item) => soma + item.quantidade_venda_item, 0);

const quantidadeTotalCompra = (compra: CompraDetalheModel) =>
  compra.itens.reduce((soma, item) => soma + item.quantidade_entrada_estoque_item, 0);

// Resumo curto e de largura previsível para a coluna "Itens" — a lista completa (nomes de produto
// podem ser bem longos, e uma compra/venda pode ter vários produtos diferentes) fica só na página
// de detalhe. Colocar a lista inteira na célula da tabela é o que quebrava o layout antes.
const resumoItens = (totalProdutos: number, totalUnidades: number) =>
  `${totalProdutos} ${totalProdutos === 1 ? "produto" : "produtos"} · ${totalUnidades} un.`;

// Cartão de indicador do resumo. O `detalhe` carrega a explicação curta do número — sem ela,
// "Custo" e "Custo total" ficam indistinguíveis para quem abre a tela.
const CardMetrica = ({
  label,
  valor,
  detalhe,
  cor = "text-foreground",
}: {
  label: string;
  valor: string | number;
  detalhe?: string;
  cor?: string;
}) => (
  <div className="rounded-xl shadow-sm border border-border bg-card p-4">
    <p className="text-xs text-muted-foreground font-medium">{label}</p>
    <p className={`text-xl md:text-2xl font-bold mt-2 ${cor}`}>{valor}</p>
    {detalhe && <p className="text-[11px] text-muted-foreground mt-1.5 leading-snug">{detalhe}</p>}
  </div>
);

const CampoBusca = ({
  valor,
  onChange,
  placeholder,
}: {
  valor: string;
  onChange: (v: string) => void;
  placeholder: string;
}) => (
  <div className="relative w-full sm:max-w-xs">
    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
      <MagnifyingGlass className="h-4 w-4 text-muted-foreground" />
    </div>
    <input
      type="text"
      value={valor}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className="block w-full pl-9 pr-8 py-2 border border-border rounded-lg bg-background text-sm placeholder-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
    />
    {valor && (
      <button
        onClick={() => onChange("")}
        className="absolute inset-y-0 right-0 pr-2.5 flex items-center text-muted-foreground hover:text-foreground"
      >
        <X size={14} />
      </button>
    )}
  </div>
);

export default function FaturamentoLucro() {
  // Esta tela só abre desconectada numa instalação que nunca integrou o ML (quem já integrou e
  // perdeu a conexão cai na tela de bloqueio). Aí o vazio não é "ainda não vendeu nada": é que não
  // existe conta de onde as vendas viriam, e é isso que a tela precisa dizer.
  const { conectado: mlConectado } = useMercadoLivre();

  const [aba, setAba] = useState<Aba>("geral");

  const [resumo, setResumo] = useState<ResumoFinanceiroModel | null>(null);
  const [ranking, setRanking] = useState<LinhaRankingLucroModel[]>([]);
  const [vendas, setVendas] = useState<VendaDetalheModel[]>([]);
  const [compras, setCompras] = useState<CompraDetalheModel[]>([]);
  const [itensCustoAusente, setItensCustoAusente] = useState<ItemCustoAusenteModel[]>([]);

  const [carregando, setCarregando] = useState(true);
  const [agrupamento, setAgrupamento] = useState<AgrupamentoLucroModel>("anuncio");
  const [periodo, setPeriodo] = useState<PeriodoModel>(PERIODO_PADRAO);
  const [filtroStatusVenda, setFiltroStatusVenda] = useState<StatusVenda | "">("");
  const [buscaVendas, setBuscaVendas] = useState("");
  const [buscaCompras, setBuscaCompras] = useState("");

  const [vendaNoModal, setVendaNoModal] = useState<VendaDetalheModel | null>(null);
  const [compraNoModal, setCompraNoModal] = useState<CompraDetalheModel | null>(null);
  const [modalCustoAusenteAberto, setModalCustoAusenteAberto] = useState(false);
  const [paginaCompras, setPaginaCompras] = useState(0);
  const [comprasPorPagina, setComprasPorPagina] = useState("20");
  const [paginaVendas, setPaginaVendas] = useState(0);
  const [vendasPorPagina, setVendasPorPagina] = useState("20");

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const paramsBase = new URLSearchParams();
      if (periodo.de) paramsBase.set("data_de", periodo.de);
      if (periodo.ate) paramsBase.set("data_ate", periodo.ate);

      const paramsVendas = new URLSearchParams(paramsBase);
      if (filtroStatusVenda) paramsVendas.set("status", filtroStatusVenda);
      if (buscaVendas.trim()) paramsVendas.set("busca", buscaVendas.trim());

      const paramsCompras = new URLSearchParams(paramsBase);
      if (buscaCompras.trim()) paramsCompras.set("busca", buscaCompras.trim());

      const [resResumo, resLucro, resVendas, resCompras, resCustos] = await Promise.all([
        fetch(`/api/financeiro/resumo?${paramsBase.toString()}`, { credentials: "include" }),
        fetch(`/api/financeiro/lucro?${paramsBase.toString()}&agrupar_por=${agrupamento}`, { credentials: "include" }),
        fetch(`/api/vendas?${paramsVendas.toString()}`, { credentials: "include" }),
        fetch(`/api/financeiro/compras?${paramsCompras.toString()}`, { credentials: "include" }),
        fetch(`/api/financeiro/custos?${paramsBase.toString()}`, { credentials: "include" }),
      ]);
      const dadosResumo = await resResumo.json();
      const dadosLucro = await resLucro.json();
      const dadosVendas = await resVendas.json();
      const dadosCompras = await resCompras.json();
      const dadosCustos = await resCustos.json();
      if (!resResumo.ok) throw new Error(dadosResumo.error || "Erro ao carregar resumo financeiro.");
      if (!resLucro.ok) throw new Error(dadosLucro.error || "Erro ao carregar ranking de lucro.");
      if (!resVendas.ok) throw new Error(dadosVendas.error || "Erro ao carregar vendas.");
      if (!resCompras.ok) throw new Error(dadosCompras.error || "Erro ao carregar compras.");
      if (!resCustos.ok) throw new Error(dadosCustos.error || "Erro ao carregar itens sem custo.");

      setResumo(dadosResumo as ResumoFinanceiroModel);
      setRanking((dadosLucro.linhas ?? []) as LinhaRankingLucroModel[]);
      setVendas((dadosVendas.vendas ?? []) as VendaDetalheModel[]);
      setCompras((dadosCompras.compras ?? []) as CompraDetalheModel[]);
      setItensCustoAusente((dadosCustos.itens_com_custo_ausente ?? []) as ItemCustoAusenteModel[]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao carregar dados financeiros.");
    } finally {
      setCarregando(false);
    }
  }, [periodo.de, periodo.ate, agrupamento, filtroStatusVenda, buscaVendas, buscaCompras]);

  useEffect(() => {
    const timeout = setTimeout(carregar, 300);
    return () => clearTimeout(timeout);
  }, [carregar]);

  const totalGastoCompras = compras.reduce((soma, c) => soma + c.valor_total_entrada, 0);

  // A página é limitada no render, não corrigida por efeito: quando um filtro encolhe a lista, a
  // página guardada pode não existir mais, e mostrar vazio até um efeito rodar seria um piscar de
  // tela sem motivo. Voltar ao início quando o filtro muda é feito nos próprios controles.
  const fatiar = <T,>(itens: T[], pagina: number, porPagina: string) => {
    const tamanho = parseInt(porPagina);
    const inicio = Math.min(pagina, Math.max(0, Math.ceil(itens.length / tamanho) - 1)) * tamanho;
    return itens.slice(inicio, inicio + tamanho);
  };

  const comprasDaPagina = fatiar(compras, paginaCompras, comprasPorPagina);
  const vendasDaPagina = fatiar(vendas, paginaVendas, vendasPorPagina);

  // Trocar o período refaz as duas listas de uma vez, então as duas voltam ao começo.
  const alterarPeriodo = (novo: PeriodoModel) => {
    setPeriodo(novo);
    setPaginaCompras(0);
    setPaginaVendas(0);
  };

  return (
    <div className="px-4 py-6 md:p-8 pb-24 md:pb-8 flex-1 w-full mx-auto max-w-7xl">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div className="inline-flex items-center gap-1 rounded-xl bg-muted p-1">
          {ABAS.map((tab) => (
            <button
              key={tab.chave}
              onClick={() => setAba(tab.chave)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                aba === tab.chave
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <FiltroPeriodo periodo={periodo} onChange={alterarPeriodo} />
      </div>

      {aba === "geral" && (
        <>
          {!carregando && resumo?.total_vendas === 0 && resumo?.total_compras === 0 ? (
            <div className="min-h-[50vh] flex flex-col items-center justify-center text-center gap-4">
              <div className="bg-muted text-muted-foreground p-5 rounded-full">
                <ChartLineUp size={32} />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-bold text-foreground">
                  {mlConectado === false ? "Conecte a conta do Mercado Livre" : "Ainda não há vendas registradas"}
                </h2>
                <p className="text-sm text-muted-foreground max-w-md">
                  {mlConectado === false
                    ? "As vendas vêm da conta do Mercado Livre. Conecte a conta em Configurações para ver os dados de venda aqui."
                    : "Os indicadores de faturamento, custos e lucro aparecem aqui assim que houver vendas."}
                </p>
              </div>
              {mlConectado === false && (
                <Link to="/configuracoes?aba=conexoes">
                  <Button className="rounded-xl">
                    <PlugsConnected size={17} />
                    Ir para Configurações
                  </Button>
                </Link>
              )}
            </div>
          ) : (
            <>
              {resumo && (
                <>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
                    <CardMetrica
                      label="Faturamento"
                      valor={formatarPreco(resumo.faturamento)}
                      detalhe={`${resumo.total_vendas} ${resumo.total_vendas === 1 ? "venda paga" : "vendas pagas"} no período`}
                    />
                    <CardMetrica
                      label="Custo das vendas"
                      valor={formatarPreco(resumo.custo)}
                      detalhe="Custo só do que foi vendido"
                    />
                    <CardMetrica
                      label="Custo total (compras)"
                      valor={formatarPreco(resumo.custo_compras)}
                      detalhe={`Tudo que entrou em estoque · ${resumo.total_compras} ${resumo.total_compras === 1 ? "compra" : "compras"}`}
                    />
                    <CardMetrica
                      label="Lucro das vendas"
                      valor={formatarPreco(resumo.lucro)}
                      detalhe="Faturamento − custo das vendas"
                      cor={resumo.lucro >= 0 ? "text-primary" : "text-destructive"}
                    />
                  </div>

                  {/* O resultado de caixa fica separado dos indicadores de venda porque mede outra
                      coisa: um mês de reposição grande fecha negativo aqui mesmo com lucro positivo
                      em cada venda, e juntar os dois números na mesma fileira confundiria os dois. */}
                  <div className="rounded-xl shadow-sm border border-border bg-card p-4 mb-6">
                    <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4">
                      <div>
                        <p className="text-xs text-muted-foreground font-medium">Resultado de caixa</p>
                        <p className="text-[11px] text-muted-foreground mt-0.5">
                          Faturamento − custo total das compras do período
                        </p>
                      </div>
                      <div className="flex items-center gap-6 md:gap-8 flex-wrap">
                        <div>
                          <p className="text-[11px] text-muted-foreground">Faturamento</p>
                          <p className="text-base font-semibold text-foreground">{formatarPreco(resumo.faturamento)}</p>
                        </div>
                        <div>
                          <p className="text-[11px] text-muted-foreground">Gastos</p>
                          <p className="text-base font-semibold text-foreground">− {formatarPreco(resumo.custo_compras)}</p>
                        </div>
                        <div className="pl-6 md:pl-8 border-l border-border">
                          <p className="text-[11px] text-muted-foreground">Resultado</p>
                          <p
                            className={`text-xl font-bold ${
                              resumo.resultado_caixa >= 0 ? "text-primary" : "text-destructive"
                            }`}
                          >
                            {formatarPreco(resumo.resultado_caixa)}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                </>
              )}

              {resumo && resumo.itens_com_custo_ausente > 0 && (
                <button
                  type="button"
                  onClick={() => setModalCustoAusenteAberto(true)}
                  className="flex items-start gap-3 rounded-xl border border-warning bg-warning/10 p-4 mb-6 w-full text-left cursor-pointer hover:bg-warning/15 transition-colors"
                >
                  <Warning className="h-5 w-5 text-warning-foreground shrink-0 mt-0.5" />
                  <p className="text-sm text-warning-foreground">
                    {resumo.itens_com_custo_ausente} item(ns) vendido(s) no período não tinham custo de produto
                    cadastrado — o lucro acima está subestimado para eles (tratados como custo zero). Cadastre o
                    custo do produto para corrigir o cálculo.{" "}
                    <span className="underline whitespace-nowrap">Ver itens</span>
                  </p>
                </button>
              )}

              <TabelaDesempenho
                linhas={ranking}
                carregando={carregando}
                agrupamento={agrupamento}
                onAgrupamentoChange={setAgrupamento}
                periodo={periodo}
              />
            </>
          )}
        </>
      )}

      {aba === "compras" && (
        <>
          {!carregando && compras.length > 0 && (
            <div className="grid grid-cols-2 gap-4 mb-6 sm:max-w-lg">
              <CardMetrica label="Total gasto no período" valor={formatarPreco(totalGastoCompras)} />
              <CardMetrica label="Entradas registradas" valor={compras.length} />
            </div>
          )}

          <div className="bg-card rounded-xl shadow-sm border border-border overflow-hidden">
            <div className="px-4 md:px-6 py-4 border-b border-border">
              <CampoBusca
                valor={buscaCompras}
                onChange={(v) => {
                  setBuscaCompras(v);
                  setPaginaCompras(0);
                }}
                placeholder="Buscar por fornecedor, produto ou código do item..."
              />
            </div>
            <div className="overflow-x-auto w-full">
              <table className="w-full text-left border-collapse min-w-[760px] md:min-w-0">
                <thead className="bg-muted/50 border-b border-border">
                  <tr>
                    <th className="px-4 md:px-6 py-4 text-xs font-bold text-muted-foreground uppercase tracking-wider">Fornecedor</th>
                    <th className="px-4 md:px-6 py-4 text-xs font-bold text-muted-foreground uppercase tracking-wider">Origem</th>
                    <th className="px-4 md:px-6 py-4 text-xs font-bold text-muted-foreground uppercase tracking-wider">Data</th>
                    <th className="px-4 md:px-6 py-4 text-xs font-bold text-muted-foreground uppercase tracking-wider">Itens</th>
                    <th className="px-4 md:px-6 py-4 text-xs font-bold text-muted-foreground uppercase tracking-wider">Valor total</th>
                    <th className="px-4 md:px-6 py-4 text-xs font-bold text-muted-foreground uppercase tracking-wider"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {carregando ? (
                    <TableLoadingRow colSpan={6} texto="Carregando compras..." />
                  ) : compras.length === 0 ? (
                    <TableEmptyRow
                      colSpan={6}
                      icone={Package}
                      titulo="Nenhuma compra encontrada"
                      dica="Entradas de estoque cadastradas em Produtos (manual ou por NF-e) aparecem aqui."
                    />
                  ) : (
                    comprasDaPagina.map((compra) => (
                      <tr key={compra.id_entrada_estoque} className="hover:bg-muted/30 transition-colors">
                        <td className="px-4 md:px-6 py-4 text-sm font-medium text-foreground max-w-[200px] truncate">
                          {compra.fornecedor_entrada_estoque}
                        </td>
                        <td className="px-4 md:px-6 py-4">
                          <Badge className="bg-muted text-muted-foreground">
                            {ORIGEM_COMPRA_LABEL[compra.origem_entrada_estoque]}
                          </Badge>
                        </td>
                        <td className="px-4 md:px-6 py-4 text-sm text-muted-foreground whitespace-nowrap">
                          {formatarData(compra.data_entrada_estoque)}
                        </td>
                        <td className="px-4 md:px-6 py-4 text-sm whitespace-nowrap">
                          <button
                            onClick={() => setCompraNoModal(compra)}
                            className="text-muted-foreground hover:text-primary hover:underline cursor-pointer"
                            title="Ver itens desta compra"
                          >
                            {resumoItens(compra.itens.length, quantidadeTotalCompra(compra))}
                          </button>
                        </td>
                        <td className="px-4 md:px-6 py-4 text-sm font-medium text-foreground whitespace-nowrap">
                          {formatarPreco(compra.valor_total_entrada)}
                        </td>
                        <td className="px-4 md:px-6 py-4 text-right">
                          <Link
                            to={`/financeiro/compras/${compra.id_entrada_estoque}`}
                            title="Ver detalhes da compra"
                            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                          >
                            Ver <ArrowRight size={13} />
                          </Link>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <PaginacaoTabela
              id="compras-por-pagina"
              rotulo="Compras por página"
              total={compras.length}
              pagina={paginaCompras}
              onPaginaChange={setPaginaCompras}
              porPagina={comprasPorPagina}
              onPorPaginaChange={setComprasPorPagina}
            />
          </div>
        </>
      )}

      {aba === "vendas" && (
        <div className="bg-card rounded-xl shadow-sm border border-border overflow-hidden">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 px-4 md:px-6 py-4 border-b border-border">
            <CampoBusca
              valor={buscaVendas}
              onChange={(v) => {
                setBuscaVendas(v);
                setPaginaVendas(0);
              }}
              placeholder="Buscar por pedido, produto ou código do item..."
            />
            <div className="relative">
              <select
                value={filtroStatusVenda}
                onChange={(e) => {
                  setFiltroStatusVenda(e.target.value as StatusVenda | "");
                  setPaginaVendas(0);
                }}
                className="appearance-none w-40 pl-3 pr-8 py-2 border border-border rounded-lg bg-muted text-sm focus:outline-none focus:ring-1 focus:ring-ring"
              >
                <option value="">Todos os status</option>
                <option value="pago">Pagas</option>
                <option value="cancelado">Canceladas</option>
              </select>
              {filtroStatusVenda && (
                <button
                  onClick={() => {
                    setFiltroStatusVenda("");
                    setPaginaVendas(0);
                  }}
                  className="absolute inset-y-0 right-0 pr-2.5 flex items-center text-muted-foreground hover:text-foreground"
                >
                  <X size={15} />
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto w-full">
            <table className="w-full text-left border-collapse min-w-[820px] md:min-w-0">
              <thead className="bg-muted/50 border-b border-border">
                <tr>
                  <th className="px-4 md:px-6 py-4 text-xs font-bold text-muted-foreground uppercase tracking-wider">Pedido</th>
                  <th className="px-4 md:px-6 py-4 text-xs font-bold text-muted-foreground uppercase tracking-wider">Data</th>
                  <th className="px-4 md:px-6 py-4 text-xs font-bold text-muted-foreground uppercase tracking-wider">Cidade/UF</th>
                  <th className="px-4 md:px-6 py-4 text-xs font-bold text-muted-foreground uppercase tracking-wider">Itens</th>
                  <th className="px-4 md:px-6 py-4 text-xs font-bold text-muted-foreground uppercase tracking-wider">Valor</th>
                  <th className="px-4 md:px-6 py-4 text-xs font-bold text-muted-foreground uppercase tracking-wider">Status</th>
                  <th className="px-4 md:px-6 py-4 text-xs font-bold text-muted-foreground uppercase tracking-wider"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {carregando ? (
                  <TableLoadingRow colSpan={6} texto="Carregando vendas..." />
                ) : vendas.length === 0 ? (
                  <TableEmptyRow colSpan={6} icone={Receipt} titulo="Nenhuma venda encontrada" />
                ) : (
                  vendasDaPagina.map((venda) => (
                    <tr key={venda.id_venda} className="hover:bg-muted/30 transition-colors">
                      <td className="px-4 md:px-6 py-4 text-sm font-medium text-foreground whitespace-nowrap">{venda.cod_venda}</td>
                      <td className="px-4 md:px-6 py-4 text-sm text-muted-foreground whitespace-nowrap">{formatarData(venda.data_venda)}</td>
                      <td className="px-4 md:px-6 py-4 text-sm text-muted-foreground whitespace-nowrap">
                        {venda.cidade_venda && venda.estado_venda
                          ? `${venda.cidade_venda}/${venda.estado_venda}`
                          : "—"}
                      </td>
                      <td className="px-4 md:px-6 py-4 text-sm whitespace-nowrap">
                        <button
                          onClick={() => setVendaNoModal(venda)}
                          className="text-muted-foreground hover:text-primary hover:underline cursor-pointer"
                          title="Ver itens desta venda"
                        >
                          {resumoItens(venda.itens.length, quantidadeTotalVenda(venda))}
                        </button>
                      </td>
                      <td className="px-4 md:px-6 py-4 text-sm font-medium text-foreground whitespace-nowrap">
                        {formatarPreco(valorVenda(venda))}
                      </td>
                      <td className="px-4 md:px-6 py-4">
                        <Badge className={STATUS_VENDA_CLASS[venda.status_venda]}>
                          {STATUS_VENDA_LABEL[venda.status_venda]}
                        </Badge>
                      </td>
                      <td className="px-4 md:px-6 py-4 text-right">
                        <Link
                          to={`/financeiro/vendas/${venda.id_venda}`}
                          title="Ver detalhes da venda"
                          className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                        >
                          Ver <ArrowRight size={13} />
                        </Link>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <PaginacaoTabela
            id="vendas-por-pagina"
            rotulo="Vendas por página"
            total={vendas.length}
            pagina={paginaVendas}
            onPaginaChange={setPaginaVendas}
            porPagina={vendasPorPagina}
            onPorPaginaChange={setVendasPorPagina}
          />
        </div>
      )}

      <Dialog open={!!compraNoModal} onOpenChange={(v) => { if (!v) setCompraNoModal(null); }}>
        <DialogContent className="max-w-md rounded-2xl p-0 overflow-hidden gap-0">
          {compraNoModal && (
            <>
              <DialogHeader className="px-6 pt-6 pb-4 border-b border-border">
                <DialogTitle className="text-base font-semibold text-foreground">
                  {compraNoModal.fornecedor_entrada_estoque}
                </DialogTitle>
                <p className="text-xs text-muted-foreground">{formatarData(compraNoModal.data_entrada_estoque)}</p>
              </DialogHeader>

              <div className="px-6 py-4 max-h-96 overflow-y-auto">
                <ul className="divide-y divide-border">
                  {compraNoModal.itens.map((item) => (
                    <li key={item.id_entrada_estoque_item} className="py-3">
                      <Link
                        to={`/produtos/view/${item.id_produto}`}
                        onClick={() => setCompraNoModal(null)}
                        className="text-sm font-medium text-foreground break-words hover:text-primary hover:underline"
                      >
                        {item.nome_produto ?? `Produto #${item.id_produto}`}
                      </Link>
                      <div className="flex items-center justify-between gap-4 mt-0.5">
                        <p className="text-xs text-muted-foreground">
                          {item.sku_produto ? (
                            <Link
                              to={`/produtos/view/${item.id_produto}`}
                              onClick={() => setCompraNoModal(null)}
                              className="font-mono hover:text-primary hover:underline"
                            >
                              {item.sku_produto}
                            </Link>
                          ) : null}
                          {item.sku_produto ? " · " : ""}
                          {item.quantidade_entrada_estoque_item} un.
                        </p>
                        <p className="text-xs font-medium text-foreground shrink-0">
                          {formatarPreco(item.custo_unitario_entrada_item)} / un.
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="px-6 py-3 border-t border-border bg-muted flex justify-end">
                <Link
                  to={`/financeiro/compras/${compraNoModal.id_entrada_estoque}`}
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                  onClick={() => setCompraNoModal(null)}
                >
                  Ver detalhes completos <ArrowRight size={13} />
                </Link>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <ModalCustosAusentes
        aberto={modalCustoAusenteAberto}
        onOpenChange={setModalCustoAusenteAberto}
        itens={itensCustoAusente}
        onAplicado={carregar}
      />

      <Dialog open={!!vendaNoModal} onOpenChange={(v) => { if (!v) setVendaNoModal(null); }}>
        <DialogContent className="max-w-md rounded-2xl p-0 overflow-hidden gap-0">
          {vendaNoModal && (
            <>
              <DialogHeader className="px-6 pt-6 pb-4 border-b border-border">
                <DialogTitle className="text-base font-semibold text-foreground">
                  Pedido {vendaNoModal.cod_venda}
                </DialogTitle>
                <p className="text-xs text-muted-foreground">{formatarData(vendaNoModal.data_venda)}</p>
              </DialogHeader>

              <div className="px-6 py-4 max-h-96 overflow-y-auto">
                <ul className="divide-y divide-border">
                  {vendaNoModal.itens.map((item) => (
                    <li key={item.id_venda_item} className="py-3">
                      {item.id_produto ? (
                        <Link
                          to={`/produtos/view/${item.id_produto}`}
                          onClick={() => setVendaNoModal(null)}
                          className="text-sm font-medium text-foreground hover:text-primary hover:underline break-words"
                        >
                          {item.nome_produto ?? `Produto #${item.id_produto}`}
                        </Link>
                      ) : (
                        <p className="text-sm font-medium text-foreground break-words">{item.titulo_anuncio}</p>
                      )}
                      <div className="flex items-center justify-between gap-4 mt-0.5">
                        <p className="text-xs text-muted-foreground">
                          {item.sku_produto ? `${item.sku_produto} · ` : ""}
                          {item.quantidade_venda_item} un.
                        </p>
                        <p className="text-xs font-medium text-foreground shrink-0">
                          {formatarPreco(item.valor_venda_item)} / un.
                        </p>
                      </div>
                      {!item.id_produto && (
                        <p className="text-[10px] text-muted-foreground/70 mt-0.5">Sem vínculo com produto do sistema</p>
                      )}
                      <Link
                        to={`/anuncios/editar/${item.id_anuncio}`}
                        onClick={() => setVendaNoModal(null)}
                        className="flex items-start gap-1 text-[11px] text-muted-foreground hover:text-primary hover:underline mt-1"
                      >
                        <span className="truncate font-mono">{item.codigo_anuncio_item}</span>
                        <ArrowSquareOut size={10} className="shrink-0 mt-0.5" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="px-6 py-3 border-t border-border bg-muted flex justify-end">
                <Link
                  to={`/financeiro/vendas/${vendaNoModal.id_venda}`}
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                  onClick={() => setVendaNoModal(null)}
                >
                  Ver detalhes completos <ArrowRight size={13} />
                </Link>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
