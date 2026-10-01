import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import toast from "react-hot-toast";

import {
  type NFeParsedModel,
  type ProductContextModel,
  type ProductModel,
  type ResultadoNFeModel,
} from "../model/productModel";

type ProductProviderProps = {
  children: ReactNode;
};

const ProductContext = createContext<ProductContextModel | null>(null);

export const useProductContext = () => {
  const ctx = useContext(ProductContext);
  if (!ctx) {
    throw new Error(
      "useProductContext deve ser usado dentro de <ProductProvider>.",
    );
  }
  return ctx;
};

// Converte um item da NF-e para o formato ProductModel usado na tabela de edição
function nfeItemToProduct(item: NFeParsedModel["itens"][number]): ProductModel {
  return {
    id_produto: 0,
    id_familia: null,
    id_categoria: 0,
    nome_produto: item.nome,
    quantidade_produto: item.quantidade,
    custo_produto: item.valor,
    sku_produto: item.codigo_fornecedor ?? "",
    gtin_produto: item.ean ?? undefined,
    ncm_produto: item.ncm ?? undefined,
    cest_produto: item.cest ?? undefined,
  };
}

export const ProductProvider = ({ children }: ProductProviderProps) => {
  const [actualProduct, setActualProduct] = useState<ProductModel | null>(null);
  const [allProducts, setAllProducts] = useState<ProductModel[]>([]);
  // Ver comentário equivalente em FamiliesContext: começa true para não piscar o estado vazio.
  const [carregandoProdutos, setCarregandoProdutos] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [produtosEmCadastro, setProdutosEmCadastro] = useState<ProductModel[]>([]);
  const [currentStep, setCurrentStep] = useState(1);
  const [produtoEmEdicao, setProdutoEmEdicao] = useState<ProductModel>();

  // ── Estado da NF-e ──────────────────────────────────────────────────────────
  const [notaNFe, setNotaNFe] = useState<NFeParsedModel | null>(null);
  const [isConsultandoNFe, setIsConsultandoNFe] = useState(false);
  const [erroConsultaNFe, setErroConsultaNFe] = useState<string | null>(null);
  const [isCadastrandoNFe, setIsCadastrandoNFe] = useState(false);
  const [categoriaIdNFe, setCategoriaIdNFe] = useState<number | null>(null);
  const [resultadoNFe, setResultadoNFe] = useState<ResultadoNFeModel | null>(null);

  // Processa dados de uma NF-e recebidos do backend
  function aplicarNFe(data: NFeParsedModel) {
    setNotaNFe(data);
    setProdutosEmCadastro(data.itens.map(nfeItemToProduct));
    setCurrentStep(2);
  }

  // Processa XML da NF-e enviado pelo usuário (Step 1 → Step 2)
  async function uploadXmlNFe(xmlString: string) {
    setIsConsultandoNFe(true);
    setErroConsultaNFe(null);
    setNotaNFe(null);
    try {
      const res = await fetch("/api/produtos/nfe/upload-xml", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ xml: xmlString }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Erro ao processar o XML.");
      aplicarNFe(data as NFeParsedModel);
    } catch (err: any) {
      setErroConsultaNFe(err?.message ?? "Erro desconhecido ao processar o XML.");
    } finally {
      setIsConsultandoNFe(false);
    }
  }

  // Salva a NF-e revisada no estoque (Step 3 → Step 4). Quando o SKU de um item já bate com um
  // produto existente, o backend soma a quantidade a ele automaticamente — não há confirmação aqui.
  async function confirmarCadastroNFe() {
    if (!notaNFe) return;

    setIsCadastrandoNFe(true);
    try {
      const res = await fetch("/api/produtos/nfe/cadastrar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          chave_nfe: notaNFe.codigo_nfe,
          fornecedor: notaNFe.fornecedor,
          data_emissao: notaNFe.data_emissao,
          itens: produtosEmCadastro.map((p) => ({
            nome_produto: p.nome_produto,
            quantidade: p.quantidade_produto,
            custo_unitario: p.custo_produto,
            id_categoria: p.id_categoria || null,
            gtin: p.gtin_produto ?? null,
            sku: p.sku_produto ?? null,
            ncm: p.ncm_produto ?? null,
            cest: p.cest_produto ?? null,
            atributos: p.atributos ?? [],
          })),
        }),
      });

      const data = await res.json();

      if (!res.ok) throw new Error(data.error ?? "Erro ao cadastrar no estoque.");

      const novos = (data.produtos as any[]).filter((p) => p.novo).length;
      const atualizados = (data.produtos as any[]).filter((p) => !p.novo).length;
      setResultadoNFe({ novos, atualizados });

      // Nota já cadastrada (nada novo) ou cadastro parcial (itens ignorados): avisa o usuário.
      if (data.ja_cadastrada || (data.ignorados ?? 0) > 0) {
        toast(data.message, { icon: "ℹ️" });
      }

      buscaTodosProdutos();
      setCurrentStep(4);
    } catch (err: any) {
      toast.error(err?.message ?? "Erro ao salvar a NF-e.");
    } finally {
      setIsCadastrandoNFe(false);
    }
  }

  // Restaura os itens da tabela para os valores originais da nota consultada
  function restaurarItensNFe() {
    if (!notaNFe) return;
    setProdutosEmCadastro(notaNFe.itens.map(nfeItemToProduct));
  }

  // Reseta todo o fluxo de cadastro por NF-e (chamado ao montar as páginas de cadastro)
  function resetFluxoNFe() {
    setCurrentStep(1);
    setNotaNFe(null);
    setProdutosEmCadastro([]);
    setErroConsultaNFe(null);
    setCategoriaIdNFe(null);
    setResultadoNFe(null);
  }

  async function deletarProduto(id: number) {
    const res = await fetch(`/api/produtos/deletar/${id}`, {
      method: "DELETE",
      credentials: "include",
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "Erro ao deletar produto.");
    buscaTodosProdutos();
  }

  // ── Cadastro manual ─────────────────────────────────────────────────────────
  // Quando o SKU de um item já bate com um produto existente, o backend soma a quantidade a ele
  // automaticamente (SKU é a identidade única do produto no banco) — não há confirmação aqui.
  async function confirmarCadastroManual() {
    try {
      const res = await fetch("/api/produtos/cadastrar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ produtos: produtosEmCadastro }),
      });

      const data = await res.json();

      if (!res.ok) throw new Error(data.error ?? "Erro ao cadastrar produtos.");
      buscaTodosProdutos();
      setCurrentStep(3);
    } catch (err: any) {
      toast.error(err?.message ?? "Erro ao cadastrar produtos.");
    }
  }

  async function editarProduto(produto: ProductModel) {
    const res = await fetch(`/api/produtos/editar/${produto.id_produto}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ produto }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "Erro ao editar produto.");
    buscaTodosProdutos();
  }

  function buscaTodosProdutos() {
    setCarregandoProdutos(true);
    fetch("/api/produtos", { credentials: "include" })
      .then((res) => res.json())
      .then((jsonBody) => setAllProducts(jsonBody.produtos ?? []))
      .finally(() => setCarregandoProdutos(false));
  }

  useEffect(() => {
    buscaTodosProdutos();
  }, []);

  const value: ProductContextModel = {
    notaNFe,
    isConsultandoNFe,
    erroConsultaNFe,
    isCadastrandoNFe,
    uploadXmlNFe,
    confirmarCadastroNFe,
    restaurarItensNFe,
    categoriaIdNFe,
    setCategoriaIdNFe,
    resultadoNFe,
    resetFluxoNFe,
    allProducts,
    carregandoProdutos,
    setActualProduct,
    actualProduct,
    setAllProducts,
    setDialogOpen,
    dialogOpen,
    produtosEmCadastro,
    setProdutosEmCadastro,
    setCurrentStep,
    currentStep,
    produtoEmEdicao,
    setProdutoEmEdicao,
    confirmarCadastroManual,
    deletarProduto,
    buscaTodosProdutos,
    editarProduto,
  };

  return (
    <ProductContext.Provider value={value}>{children}</ProductContext.Provider>
  );
};

export default ProductContext;
