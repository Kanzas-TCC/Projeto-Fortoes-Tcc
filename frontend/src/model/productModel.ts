export interface NFeItemModel {
  nome: string;
  quantidade: number;
  valor: number;
  ean: string | null;
  ncm: string | null;
  cest: string | null;
  codigo_fornecedor: string | null;
}

export interface NFeParsedModel {
  codigo_nfe: string;
  fornecedor: string;
  cnpj_fornecedor: string;
  data_emissao: string;
  numero_nota: string;
  valor_total: number;
  itens: NFeItemModel[];
}

export interface ResultadoNFeModel {
  novos: number;
  atualizados: number;
}

export interface ProductContextModel {
  notaNFe: NFeParsedModel | null;
  isConsultandoNFe: boolean;
  erroConsultaNFe: string | null;
  isCadastrandoNFe: boolean;
  uploadXmlNFe: (xmlString: string) => Promise<void>;
  confirmarCadastroNFe: () => Promise<void>;
  restaurarItensNFe: () => void;
  categoriaIdNFe: number | null;
  setCategoriaIdNFe: React.Dispatch<React.SetStateAction<number | null>>;
  resultadoNFe: ResultadoNFeModel | null;
  allProducts: ProductModel[],
  carregandoProdutos: boolean,
  setAllProducts: React.Dispatch<React.SetStateAction<ProductModel[]>>,
  setActualProduct: React.Dispatch<React.SetStateAction<ProductModel | null>>,
  actualProduct: ProductModel | null,
  setDialogOpen: React.Dispatch<React.SetStateAction<boolean>>,
  dialogOpen: boolean,
  setProdutosEmCadastro: React.Dispatch<React.SetStateAction<ProductModel[]>>,
  produtosEmCadastro: ProductModel[],
  setCurrentStep: React.Dispatch<React.SetStateAction<number>>,
  currentStep: number,
  setProdutoEmEdicao: React.Dispatch<React.SetStateAction<ProductModel | undefined>>,
  produtoEmEdicao: ProductModel | undefined,
  confirmarCadastroManual: () => void
  resetFluxoNFe: () => void,
  deletarProduto: (id: number) => void,
  buscaTodosProdutos: () => void,
  editarProduto: (produto: ProductModel) => Promise<void>,
}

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
  // Embalagem: altura/largura/comprimento em cm e peso em gramas. É do produto físico, não da
  // categoria. O Mercado Livre só as exige em parte das categorias (fluxo Mercado Envios que pede
  // dimensão), então ficam opcionais aqui e quem cobra é a validação do anúncio.
  altura_embalagem_produto?: number | null,
  largura_embalagem_produto?: number | null,
  comprimento_embalagem_produto?: number | null,
  peso_embalagem_produto?: number | null,
  atributos?: { id_atributo: number; valor: string }[],
}

// Resultado da busca de produtos por nome ou GTIN (GET /api/produtos/busca), usado pelo campo de SKU
// nas telas de cadastro (manual e NF-e) para o usuário achar o SKU do produto já existente em vez de
// digitar um SKU novo à toa — quando o SKU digitado bate com um produto existente, a quantidade é
// somada a ele automaticamente no cadastro, sem perguntar nada (ver serviceCadastrarProdutoManual e
// cadastrarPorNFe no backend).
export interface ProdutoBuscaModel {
  id_produto: number;
  nome_produto: string;
  sku_produto: string;
  gtin_produto: string | null;
  quantidade_produto: number;
}
