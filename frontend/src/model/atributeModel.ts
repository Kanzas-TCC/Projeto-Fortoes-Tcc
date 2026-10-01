export interface AtributoModel { 
    id_atributo: number,
    nome_atributo: string
}

export interface AtributoOpcaoModel { 
    id_atributo_opcao: number,
    id_atributo: number,
    id_unidade: number,
    valor_atributo_opcao: string
}
