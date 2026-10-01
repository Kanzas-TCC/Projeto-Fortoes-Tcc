import type { FamilieModel, FamiliesContextModel } from "@/model/familiaModel";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import toast from "react-hot-toast";

type FamiliesProviderProps = {
  children: ReactNode;
};

const FamiliesContext = createContext<FamiliesContextModel | null>(null);

export const useFamiliesContext = () => {
  const ctx = useContext(FamiliesContext);
  if (!ctx) {
    throw new Error(
      "useFamiliesContext deve ser usado dentro de <FamiliesProvider>.",
    );
  }
  return ctx;
};

export const FamiliesProvider = ({ children }: FamiliesProviderProps) => {
  const [allFamilies, setAllFamilies] = useState<FamilieModel[]>([]);
  // Começa true para a listagem mostrar o spinner já na primeira renderização, antes do efeito
  // de carga rodar — senão o estado vazio pisca por um frame.
  const [carregando, setCarregando] = useState(true);

  async function buscaTodasFamilias() {
    try {
      setCarregando(true);
      const res = await fetch("/api/familias/", { credentials: "include" });
      const data = await res.json();
      if (res.ok) {
        setAllFamilies(data.families ?? []);
      }
    } catch {
      toast.error("Erro ao carregar famílias.");
    } finally {
      setCarregando(false);
    }
  }

  async function adicionarFamilia(nomeFamilia: string, idsProdutos: number[]) {
    const res = await fetch("/api/familias/cadastrar", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ nomeFamilia, idsProdutos }),
    });

    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.error || "Erro ao cadastrar família.");
    }

    await buscaTodasFamilias();
  }

  async function editarFamilia(id: number, nomeFamilia: string) {
    const res = await fetch(`/api/familias/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ nomeFamilia }),
    });

    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.error || "Erro ao editar família.");
    }

    await buscaTodasFamilias();
  }

  async function vincularProduto(idFamilia: number, idProduto: number) {
    const res = await fetch(`/api/familias/${idFamilia}/vincular-produto`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ idProduto }),
    });

    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.error || "Erro ao vincular produto.");
    }

    await buscaTodasFamilias();
  }

  async function desvincularProduto(idProduto: number) {
    const res = await fetch(`/api/familias/produto/${idProduto}/desvincular`, {
      method: "DELETE",
      credentials: "include",
    });

    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.error || "Erro ao desvincular produto.");
    }

    await buscaTodasFamilias();
  }

  async function deletarFamilia(id: number) {
    const res = await fetch(`/api/familias/${id}`, {
      method: "DELETE",
      credentials: "include",
    });

    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.error || "Erro ao deletar família.");
    }

    await buscaTodasFamilias();
  }

  useEffect(() => {
    buscaTodasFamilias();
  }, []);

  const value: FamiliesContextModel = {
    allFamilies,
    setAllFamilies,
    carregando,
    adicionarFamilia,
    editarFamilia,
    vincularProduto,
    desvincularProduto,
    deletarFamilia,
  };

  return (
    <FamiliesContext.Provider value={value}>
      {children}
    </FamiliesContext.Provider>
  );
};

export default FamiliesContext;
