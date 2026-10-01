//Tipagem controller
export type TipoOrigemCadastroProduto = "MANUAL" | "NFE";

export interface ProductModel {
    id_produto: number,
    id_familia?: number | null
    id_categoria: number
    nome_produto: string,
    quantidade_produto: number,
    custo_produto: number,
    sku_produto: string,
    gtin_produto: string | undefined,
    ncm_produto: string | undefined,
    cest_produto: string | undefined,
    // Embalagem: altura/largura/comprimento em cm, peso em gramas. Null = ainda não medido.
    // O Mercado Envios exige as quatro na publicação (SELLER_PACKAGE_*, montado em
    // services/anuncios.ts), e são do produto físico — não da categoria.
    altura_embalagem_produto?: number | null,
    largura_embalagem_produto?: number | null,
    comprimento_embalagem_produto?: number | null,
    peso_embalagem_produto?: number | null,
    atributos?: { id_atributo: number; valor: string }[],
}

// Resultado da busca de produtos por nome ou GTIN, usada pelo campo de SKU nas telas de cadastro
// (manual e NF-e) para o usuário achar o produto já existente em vez de digitar um SKU novo à toa.
export interface ProdutoBuscaModel {
    id_produto: number,
    nome_produto: string,
    sku_produto: string,
    gtin_produto: string | null,
    quantidade_produto: number,
}
