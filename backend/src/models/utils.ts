export type ErroController = {
  status?: number;
  message?: string;
  details?: unknown;
};

export interface NFeItem {
    id_item: number;
    nome: string;
    quantidade: number;
    valor: number;
    ean: string | null;
    ncm: string | null;
    cest: string | null;
    codigo_fornecedor: string | null;
}

export interface NFeParsed {
    codigo_nfe: string;
    fornecedor: string;
    cnpj_fornecedor: string;
    data_emissao: string;
    numero_nota: string;
    valor_total: number;
    itens: NFeItem[];
}