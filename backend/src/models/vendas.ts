export type Venda = {
    id_venda: number;
    cod_venda: string;
    estado_venda: string | null;
    cidade_venda: string | null;
    data_venda: Date | string;
    valor_total_venda: number;
    status_venda: "pago" | "cancelado";
    baixa_estoque_aplicada_venda: boolean;
    // Nome do comprador quando o pedido do ML devolve first_name/last_name; nickname é o apelido
    // público (sempre presente, mesmo quando o nome completo não vem por privacidade).
    nome_comprador_venda: string | null;
    apelido_comprador_venda: string | null;
};

export type VendaItem = {
    id_venda_item: number;
    id_venda: number;
    id_anuncio_item: number;
    quantidade_venda_item: number;
    valor_venda_item: number;
    custo_venda_item: number | null;
};

// Linha exibida em /vendas e em /financeiro: venda + o que ela vendeu, já com o vínculo até o
// anúncio e o produto, que é quem sabe o custo. custo_venda_item nulo sinaliza que o produto não
// tinha custo_produto cadastrado no momento da venda — não deve ser escondido, e sim mostrado como
// dado incompleto (ver #25).
export type VendaItemDetalhe = {
    id_venda_item: number;
    id_anuncio_item: number;
    codigo_anuncio_item: string;
    id_anuncio: number;
    codigo_anuncio: string;
    titulo_anuncio: string;
    id_produto: number | null;
    nome_produto: string | null;
    // Código interno do produto (SKU) — só existe quando o item do anúncio está vinculado a um
    // produto cadastrado no sistema; é por esse campo que a busca de "código do item no sistema"
    // encontra a venda.
    sku_produto: string | null;
    quantidade_venda_item: number;
    valor_venda_item: number;
    custo_venda_item: number | null;
};

export type VendaDetalhe = Venda & {
    itens: VendaItemDetalhe[];
};

export type FiltroVendas = {
    data_de?: string;
    data_ate?: string;
    status?: "pago" | "cancelado";
    id_anuncio?: number;
    id_produto?: number;
    id_familia?: number;
    // Busca livre por código do pedido, nome do produto, SKU interno ou código do MLB.
    busca?: string;
};

export type ResultadoSincronizacaoVendas = {
    pedidos_encontrados: number;
    vendas_inseridas: number;
    vendas_atualizadas: number;
    baixas_estoque_aplicadas: number;
    // Itens de pedidos do ML sem anuncio_item correspondente no banco local (anúncio nunca
    // sincronizado, ou já excluído) — a venda é salva mesmo assim, mas o item fica de fora do
    // financeiro até o anúncio ser vinculado/sincronizado.
    avisos: string[];
};
