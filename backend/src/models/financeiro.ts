export type FiltroFinanceiro = {
    data_de?: string;
    data_ate?: string;
    id_anuncio?: number;
    id_familia?: number;
    id_produto?: number;
};

// Dois custos convivem aqui de propósito, porque respondem a perguntas diferentes:
// - `custo` é o CMV (custo da mercadoria vendida): só o custo dos itens que efetivamente saíram em
//   venda paga. Confrontado com o faturamento, dá a margem real do que foi vendido (`lucro`).
// - `custo_compras` é tudo que foi gasto em entrada de estoque no período, vendido ou não.
//   Confrontado com o faturamento, dá o resultado de caixa (`resultado_caixa`), que fica negativo
//   num mês de reposição grande sem que isso signifique prejuízo por venda.
// Mostrar só um dos dois esconde metade da realidade do negócio, então o resumo devolve os dois.
export type ResumoFinanceiro = {
    faturamento: number;
    custo: number;
    lucro: number;
    custo_compras: number;
    resultado_caixa: number;
    total_vendas: number;
    total_compras: number;
    // Itens vendidos cujo produto não tinha custo_produto cadastrado — o lucro calculado ignora
    // esses itens (custo tratado como 0), então precisa ficar visível que o número está subestimado
    // em vez de passar uma falsa sensação de precisão (ver #25: "divergência deve ser sinalizada").
    itens_com_custo_ausente: number;
};

export type AgrupamentoLucro = "produto" | "familia" | "anuncio" | "dia" | "semana" | "mes";

export type LinhaRankingLucro = {
    chave: string;
    rotulo: string;
    // Anúncio do grupo, quando ele corresponde a um só — sempre no agrupamento por anúncio, e
    // também nos grupos sem vínculo dos outros. A tela usa para oferecer o atalho de vinculação.
    id_anuncio: number | null;
    // Produto sem família, mostrado como grupo próprio em vez de somar a um balde "Sem família":
    // não ter família caracteriza um produto individual, não um cadastro incompleto.
    individual: boolean;
    faturamento: number;
    custo: number;
    lucro: number;
    itens_com_custo_ausente: number;
    // Unidades vendidas, não pedidos: o que interessa por anúncio é quanto saiu, e um pedido de 3
    // unidades vale 3. Só de venda paga — cancelada nunca entra, a base filtra status_venda='pago'.
    quantidade_vendida: number;
    // Faturamento ÷ quantidade: a média ponderada do que realmente saiu, não o preço de tabela do
    // anúncio (que muda ao longo do período e não fica registrado por venda).
    preco_medio_unitario: number;
    // Anúncios distintos somados no grupo. Serve à linha "Sem produto vinculado", que junta muitos
    // anúncios e precisa dizer quantos são em vez de parecer um único item.
    total_anuncios: number;
    // Alguma venda do grupo tem custo gravado — pelo produto vinculado ou por uma regra aplicada no
    // modal de custos ausentes. É isso, e não ter SKU, que decide se custo/lucro têm número: um
    // anúncio sem produto com custo estimado tem lucro de verdade para mostrar.
    possui_custo: boolean;
    // Alguma venda do grupo tem custo gravado sem produto vinculado, ou seja, estimado por regra.
    custo_estimado: boolean;
    // SKUs internos dos produtos vinculados ao grupo. Vazio significa nenhum vínculo; o custo pode
    // existir mesmo assim, estimado no modal de custos (ver possui_custo/custo_estimado).
    skus: string[];
};

// Um item de venda sem custo_produto cadastrado no momento da venda — usado para sinalizar dados
// incompletos em vez de escondê-los atrás de um lucro calculado como se o custo fosse zero.
export type ItemCustoAusente = {
    id_venda_item: number;
    id_venda: number;
    cod_venda: string;
    data_venda: Date | string;
    id_anuncio: number;
    id_anuncio_item: number;
    codigo_anuncio_item: string;
    // Tipo do anúncio e categoria do produto vinculado (quando há): é o que a consulta de tarifa do
    // ML precisa, além do preço, para a tela prever o mesmo custo que o backend vai gravar.
    tipo_anuncio: "classico" | "premium";
    id_categoria: number | null;
    // Título do anúncio no ML. É o que a tela mostra quando o item não tem produto do sistema
    // vinculado: "Sem vínculo" descreve a pendência, mas não diz ao usuário o que foi vendido.
    titulo_anuncio: string;
    nome_produto: string | null;
    quantidade_venda_item: number;
    valor_venda_item: number;
};

// Regra escolhida na tela para preencher o custo de vendas que nasceram sem ele.
export type RegraCustoEstimado =
    // Custo zero: o lucro passa a ser o faturamento inteiro. Assumido explicitamente, não por
    // omissão como acontecia antes.
    | { tipo: "zero" }
    // Lucro alvo: o custo é deduzido do preço de venda, descontada a tarifa do ML.
    // custo = valor / (1 + percentual/100) - tarifa
    | { tipo: "lucro"; percentual: number };

// Aba "Compras" do financeiro: gasto da empresa registrado em entrada_estoque (NF-e ou cadastro
// manual de produto), não em venda — é o outro lado do fluxo de caixa.
export type CompraItemDetalhe = {
    id_entrada_estoque_item: number;
    id_produto: number;
    nome_produto: string | null;
    sku_produto: string | null;
    gtin_produto: string | null;
    ncm_produto: string | null;
    cest_produto: string | null;
    quantidade_entrada_estoque_item: number;
    custo_unitario_entrada_item: number;
};

export type CompraDetalhe = {
    id_entrada_estoque: number;
    origem_entrada_estoque: "NFE" | "MANUAL";
    chave_nfe_entrada_estoque: string | null;
    fornecedor_entrada_estoque: string;
    data_entrada_estoque: Date | string;
    observacao_entrada_estoque: string;
    valor_total_entrada: number;
    itens: CompraItemDetalhe[];
};

export type FiltroCompras = {
    data_de?: string;
    data_ate?: string;
    id_produto?: number;
    // Busca livre por fornecedor, chave de NF-e, nome do produto ou SKU interno.
    busca?: string;
};
