import type {
  AtributoInput,
  CategoriaModel,
  CategoriesContextModel,
  DependentesModel,
} from "@/model/categoriaModel";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import toast from "react-hot-toast";

type CategoriesProviderProps = {
  children: ReactNode;
};

const CategorieContext = createContext<CategoriesContextModel | null>(null);

export const useCategorieContext = () => {
  const ctx = useContext(CategorieContext);
  if (!ctx) {
    throw new Error(
      "useCategorieContext deve ser usado dentro de <CategoriesProvider>.",
    );
  }
  return ctx;
};

export const CategoriesProvider = ({ children }: CategoriesProviderProps) => {
  const [allCategories, setAllCategories] = useState<CategoriaModel[]>([]);
  // Ver comentário equivalente em FamiliesContext: começa true para não piscar o estado vazio.
  const [carregando, setCarregando] = useState(true);

  async function buscaTodasCategorias() {
    try {
      setCarregando(true);
      const res = await fetch("/api/categorias/", { credentials: "include" });
      const data = await res.json();
      if (res.ok) setAllCategories(data.categorias ?? []);
    } catch {
      toast.error("Erro ao carregar categorias.");
    } finally {
      setCarregando(false);
    }
  }

  async function adicionarCategoria(nome: string, atributos: AtributoInput[], codigoCategoriaMl?: string | null) {
    const res = await fetch("/api/categorias/cadastrar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ categoria: nome, atributos, codigo_categoria_ml: codigoCategoriaMl ?? null }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Erro ao cadastrar categoria.");
    await buscaTodasCategorias();
  }

  async function editarCategoria(id: number, nome: string, atributos: AtributoInput[], codigoCategoriaMl?: string | null) {
    const res = await fetch(`/api/categorias/editar/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ nome_categoria: nome, atributos, codigo_categoria_ml: codigoCategoriaMl ?? null }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Erro ao editar categoria.");
    await buscaTodasCategorias();
  }

  async function deletarCategoria(
    id: number,
    idCategoriaDestino?: number,
    migracoes?: { id_produto: number; id_categoria_destino: number; atributos?: { id_atributo: number; valor: string }[] }[],
  ) {
    const body: Record<string, unknown> = {};
    if (idCategoriaDestino) body.id_categoria_destino = idCategoriaDestino;
    if (migracoes?.length) body.migracoes = migracoes;

    const res = await fetch(`/api/categorias/deletar/${id}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Erro ao deletar categoria.");
    await buscaTodasCategorias();
  }

  async function buscarDependentes(id: number): Promise<DependentesModel> {
    const res = await fetch(`/api/categorias/${id}/dependentes`, { credentials: "include" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Erro ao buscar dependentes.");
    return data as DependentesModel;
  }

  useEffect(() => {
    buscaTodasCategorias();
  }, []);

  const value: CategoriesContextModel = {
    allCategories,
    setAllCategories,
    carregando,
    adicionarCategoria,
    editarCategoria,
    deletarCategoria,
    buscarDependentes,
  };

  return (
    <CategorieContext.Provider value={value}>
      {children}
    </CategorieContext.Provider>
  );
};

export default CategorieContext;
