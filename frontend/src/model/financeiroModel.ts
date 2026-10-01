export type AgrupamentoLucroModel = "produto" | "familia" | "anuncio" | "dia" | "semana" | "mes";

export interface ResumoFinanceiroModel {
  faturamento: number;
  // Custo da mercadoria vendida: só o custo do que saiu em venda paga.
  custo: number;
  // faturamento - custo: a margem do que foi vendido.
  lucro: number;
  // Tudo que foi gasto em entrada de estoque no período, vendido ou não.
  custo_compras: number;
  // faturamento - custo_compras: o resultado de caixa do período.
  resultado_caixa: number;
  total_vendas: number;
  total_compras: number;
  itens_com_custo_ausente: number;
}

export interface LinhaRankingLucroModel {
  chave: string;
  rotulo: string;
  // Anúncio do grupo, quando ele corresponde a um só. Habilita o atalho de vinculação na linha.
  id_anuncio: number | null;
  // Produto que existe no sistema mas não pertence a nenhuma família — individual, não incompleto.
  individual: boolean;
  faturamento: number;
  custo: number;
  lucro: number;
  itens_com_custo_ausente: number;
  // Unidades vendidas em vendas pagas (canceladas não entram), não número de pedidos.
  quantidade_vendida: number;
  // Faturamento ÷ quantidade — média do que saiu, não o preço de tabela do anúncio.
  preco_medio_unitario: number;
  // Anúncios distintos somados no grupo — a linha "Sem produto vinculado" junta vários.
  total_anuncios: number;
  // Alguma venda do grupo tem custo gravado (do produto ou estimado no modal). Sem isso não há
  // custo, e custo/lucro/margem aparecem "—".
  possui_custo: boolean;
  // Parte do custo do grupo foi estimada por regra, sem produto vinculado.
  custo_estimado: boolean;
  // Vazio = nenhum produto do sistema vinculado.
  skus: string[];
}

export interface ItemCustoAusenteModel {
  id_venda_item: number;
  id_venda: number;
  cod_venda: string;
  data_venda: string;
  id_anuncio: number;
  id_anuncio_item: number;
  codigo_anuncio_item: string;
  titulo_anuncio: string;
  nome_produto: string | null;
  quantidade_venda_item: number;
  valor_venda_item: number;
  // Tipo do anúncio e categoria do produto vinculado (quando há): o modal precisa dos dois para
  // consultar a tarifa do ML e prever o mesmo custo que o backend vai gravar.
  tipo_anuncio: "classico" | "premium";
  id_categoria: number | null;
}

export interface FiltroFinanceiroModel {
  data_de?: string;
  data_ate?: string;
  id_anuncio?: number;
  id_familia?: number;
  id_produto?: number;
}

export interface CompraItemDetalheModel {
  id_entrada_estoque_item: number;
  id_produto: number;
  nome_produto: string | null;
  sku_produto: string | null;
  gtin_produto: string | null;
  ncm_produto: string | null;
  cest_produto: string | null;
  quantidade_entrada_estoque_item: number;
  custo_unitario_entrada_item: number;
}

export interface CompraDetalheModel {
  id_entrada_estoque: number;
  origem_entrada_estoque: "NFE" | "MANUAL";
  chave_nfe_entrada_estoque: string | null;
  fornecedor_entrada_estoque: string;
  data_entrada_estoque: string;
  observacao_entrada_estoque: string;
  valor_total_entrada: number;
  itens: CompraItemDetalheModel[];
}
