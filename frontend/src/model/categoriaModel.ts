export interface CategoriaModel {
  id_categoria: number;
  codigo_categoria_ml: string | null;
  nome_categoria: string;
  total_atributos?: number;
}

export interface AtributoOpcaoModel {
  id_atributo_opcao: number;
  valor_atributo_opcao: string;
}

export interface AtributoModel {
  id_atributo: number;
  nome_atributo: string;
  codigo_atributo_ml: string | null;
  id_unidade: number | null;
  nome_unidade: string | null;
  obrigatorio_categoria_atributo?: boolean;
  opcoes?: AtributoOpcaoModel[];
}

export interface UnidadeModel {
  id_unidade: number;
  nome_unidade: string;
}

export interface AtributoInput {
  nome_atributo: string;
  id_atributo?: number | null;
  id_unidade?: number | null;
  nome_unidade?: string | null;
  codigo_atributo_ml?: string | null;
  // Se o Mercado Livre aceita este atributo variando na categoria (tag allow_variations). Vem do
  // ML, não é escolha do usuário — "variante" só pode ser marcado onde isto é verdadeiro.
  permite_variacao: boolean;
  variante: boolean;
  obrigatorio: boolean;
  opcoes?: { valor: string }[];
}

export interface AtributoMLImportado {
  nome_atributo: string;
  codigo_atributo_ml: string;
  obrigatorio: boolean;
  permite_variacao: boolean;
  variante: boolean;
  opcoes: string[];
  unidade_ml: string | null;
}

export interface DependentesModel {
  produtos: { id_produto: number; nome_produto: string; sku_produto: string }[];
  atributos_orfaos: { id_atributo: number; nome_atributo: string }[];
}

export interface CategoriaMLModel {
  category_id: string;
  category_name: string;
  domain_name?: string;
}

export interface CategoriesContextModel {
  allCategories: CategoriaModel[];
  setAllCategories: React.Dispatch<React.SetStateAction<CategoriaModel[]>>;
  carregando: boolean;
  adicionarCategoria: (nome: string, atributos: AtributoInput[], codigoCategoriaMl?: string | null) => Promise<void>;
  editarCategoria: (id: number, nome: string, atributos: AtributoInput[], codigoCategoriaMl?: string | null) => Promise<void>;
  deletarCategoria: (id: number, idCategoriaDestino?: number, migracoes?: { id_produto: number; id_categoria_destino: number; atributos?: { id_atributo: number; valor: string }[] }[]) => Promise<void>;
  buscarDependentes: (id: number) => Promise<DependentesModel>;
}
