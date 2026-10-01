export type Anuncio = {
    id_anuncio: number;
    tipo_origem_anuncio: "produto" | "familia" | "importado";
    id_familia: number | null;
    id_produto: number | null;
    codigo_anuncio: string;
    titulo_anuncio: string;
    tipo_anuncio: "classico" | "premium";
    descricao_anuncio: string | null;
    status_anuncio: "rascunho" | "ativo" | "pausado" | "encerrado";
    permalink_anuncio: string | null;
};

export type ImagemAnuncio = {
    id_imagem: number;
    url_imagem: string;
    ordem_exibicao_imagem: number;
};

export type AnuncioItem = {
    id_anuncio_item: number;
    id_anuncio: number;
    id_produto: number | null;
    codigo_anuncio_item: string;
    nome_anuncio_item: string | null;
    valor_venda_anuncio_item: number;
    quantidade_anuncio_item: number;
    status_anuncio_item: "ativo" | "pausado" | "encerrado";
    atributos_anuncio_item: Record<string, string> | null;
    // Link público do MLB (como o comprador vê), devolvido pela API em "permalink". Null em item
    // ainda não publicado (rascunho) ou sincronizado antes dessa coluna existir.
    permalink_anuncio_item: string | null;
    // Tabela de medidas com que este item foi publicado (SIZE_GRID_ID) e a linha do seu tamanho
    // (SIZE_GRID_ROW_ID). Null fora de categoria de moda e em anúncio importado publicado fora daqui.
    codigo_grade_ml: string | null;
    codigo_linha_grade_ml: string | null;
    // Galeria própria do item: no ML cada MLB (variação/membro de família) tem seu próprio array de
    // pictures — o anúncio-pai em si não tem imagens. Exceção: itens de variação NATIVA do ML
    // ("-VAR-{id}", ver persistirAnuncioComVariacoes) compartilham fisicamente um único MLB, então
    // essa galeria vem duplicada e igual entre os irmãos — não é um bug, é o que o ML permite ali.
    imagens: ImagemAnuncio[];
};

export type AnuncioComItens = Anuncio & {
    itens: AnuncioItem[];
};

// Galeria final desejada para UM item, já na ordem (índice = ordem_exibicao_imagem, 0 = capa).
export type EdicaoImagem = {
    url_imagem: string;
    ordem_exibicao_imagem: number;
};

// Payload de edição: campos opcionais do anúncio + itens (variações) a atualizar.
export type EdicaoAnuncioItem = {
    id_anuncio_item: number;
    valor_venda_anuncio_item: number;
    quantidade_anuncio_item: number;
    // Status individual do item (variação/MLB membro). Em anúncio de família cada membro pode ter
    // um status independente no ML; quando ausente, cai no status_anuncio geral (ver editarAnuncio).
    status_anuncio_item?: "ativo" | "pausado" | "encerrado";
    // Galeria própria do item. Ausente = não mexe nas fotos desse item.
    imagens?: EdicaoImagem[];
};

export type EdicaoAnuncio = {
    titulo_anuncio?: string;
    descricao_anuncio?: string | null;
    status_anuncio?: "rascunho" | "ativo" | "pausado" | "encerrado";
    itens?: EdicaoAnuncioItem[];
};

// Resultado de uma edição: o anúncio já regravado mais os avisos que o Mercado Livre devolveu
// junto de um 200 OK. Um PUT bem-sucedido não garante que tudo foi aplicado (ver
// extrairAvisosMercadoLivre em utils/mercadoLivre.ts), então os avisos precisam chegar à tela.
export type ResultadoEdicaoAnuncio = {
    anuncio: AnuncioComItens;
    avisos: string[];
};

// Payload de criação: publica um anúncio novo no ML a partir de um produto ou de uma família
// (variações nativas do ML). Imagens já devem estar hospedadas no ML (ver POST /anuncios/imagens,
// que sobe a imagem independente do anúncio existir).
export type CriacaoAnuncioBase = {
    tipo_anuncio: "classico" | "premium";
    titulo_anuncio: string;
    descricao_anuncio?: string;
    imagens: { url_imagem: string; ordem_exibicao_imagem: number }[];
    // Tabela de medidas (guia de tamanhos) do Mercado Livre, obrigatória em categoria de moda:
    // é o SIZE_GRID_ID do anúncio inteiro. Vem do que a tela escolheu em GET /api/anuncios/grades;
    // fora de moda fica ausente e o backend ignora. A linha de cada item (SIZE_GRID_ROW_ID) vai
    // junto do item — e, quando não vier, é deduzida do atributo Tamanho do produto.
    codigo_grade_ml?: string | null;
};

export type CriacaoAnuncioProduto = CriacaoAnuncioBase & {
    tipo_origem_anuncio: "produto";
    id_produto: number;
    valor_venda_anuncio_item: number;
    quantidade_anuncio_item: number;
    codigo_linha_grade_ml?: string | null;
};

export type CriacaoAnuncioItemFamilia = {
    id_produto: number;
    valor_venda_anuncio_item: number;
    quantidade_anuncio_item: number;
    // Fotos só desta variação. No modelo User Products cada variação é um anúncio próprio no ML,
    // com galeria própria; quando vem vazio a variação herda as imagens comuns do anúncio.
    imagens?: { url_imagem: string; ordem_exibicao_imagem: number }[];
    // Linha da tabela de medidas correspondente ao tamanho desta variação ("<chart_id>:<n>").
    codigo_linha_grade_ml?: string | null;
};

export type CriacaoAnuncioFamilia = CriacaoAnuncioBase & {
    tipo_origem_anuncio: "familia";
    id_familia: number;
    itens: CriacaoAnuncioItemFamilia[];
};

export type CriacaoAnuncio = CriacaoAnuncioProduto | CriacaoAnuncioFamilia;

export type AnuncioListagem = {
    id_anuncio: number;
    codigo_anuncio: string;
    titulo_anuncio: string;
    tipo_anuncio: "classico" | "premium";
    status_anuncio: "rascunho" | "ativo" | "pausado" | "encerrado";
    permalink_anuncio: string | null;
    tipo_origem_anuncio: "produto" | "familia" | "importado";
    id_familia: number | null;
    nome_familia: string | null;
    id_produto: number | null;
    nome_produto: string | null;
    preco_minimo: number | null;
    preco_maximo: number | null;
    quantidade_total: number;
    total_itens: number;
    total_variacoes: number;
    thumbnail: string | null;
    custo_minimo: number | null;
    custo_maximo: number | null;
    itens_com_custo: number;
    itens_com_produto: number;
    // Custo médio atribuído por regra às vendas deste anúncio (Financeiro), quando não há produto
    // vinculado de onde tirar custo de verdade. Null quando nunca se aplicou regra.
    custo_estimado: number | null;
    id_categoria: number | null;
};

export type ResultadoSincronizacao = {
    inseridos: number;
    atualizados: number;
    total: number;
};
