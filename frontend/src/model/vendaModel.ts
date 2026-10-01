export type StatusVenda = "pago" | "cancelado";

export interface VendaItemDetalheModel {
  id_venda_item: number;
  id_anuncio_item: number;
  codigo_anuncio_item: string;
  id_anuncio: number;
  codigo_anuncio: string;
  titulo_anuncio: string;
  id_produto: number | null;
  nome_produto: string | null;
  sku_produto: string | null;
  quantidade_venda_item: number;
  valor_venda_item: number;
  custo_venda_item: number | null;
}

export interface VendaDetalheModel {
  id_venda: number;
  cod_venda: string;
  estado_venda: string | null;
  cidade_venda: string | null;
  data_venda: string;
  valor_total_venda: number;
  status_venda: StatusVenda;
  baixa_estoque_aplicada_venda: boolean;
  nome_comprador_venda: string | null;
  apelido_comprador_venda: string | null;
  itens: VendaItemDetalheModel[];
}

export interface FiltroVendasModel {
  data_de?: string;
  data_ate?: string;
  status?: StatusVenda;
  id_anuncio?: number;
  id_produto?: number;
  busca?: string;
}

export interface ResultadoSincronizacaoVendasModel {
  pedidos_encontrados: number;
  vendas_inseridas: number;
  vendas_atualizadas: number;
  baixas_estoque_aplicadas: number;
  avisos: string[];
}
