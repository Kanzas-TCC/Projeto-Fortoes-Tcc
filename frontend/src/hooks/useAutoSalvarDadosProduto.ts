import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";

// Gravação automática dos dados do produto (atributos e custo) enquanto o usuário digita, no lugar
// do antigo botão "Salvar no produto". O botão era um passo fácil de esquecer: o payload que vai ao
// Mercado Livre é montado no backend a partir do produto, então um atributo digitado e não salvo
// simplesmente não ia junto do anúncio — e o erro só aparecia lá na frente, na resposta do ML.
//
// Três cuidados que o salvamento por campo exige e que o botão não exigia:
//
// 1. Debounce por campo, não por formulário. A chave é (id_produto, campo): digitar em "Cor" não
//    adia a gravação de "Tamanho", e cada tecla em "Cor" reinicia só o timer dela.
// 2. Fila sequencial por produto. O PATCH é o mesmo endpoint para qualquer campo do produto e faz
//    upsert linha a linha; dois PATCH em voo ao mesmo tempo no mesmo produto podem terminar fora de
//    ordem e gravar o valor antigo por último. Uma requisição por produto de cada vez resolve.
// 3. Rollback quando o servidor recusa. A validação de lista fechada (validarValoresDeLista, em
//    services/produtos.ts) devolve 400 para valor fora da lista do ML. Sem rollback a tela ficaria
//    mostrando um valor que o banco não tem, e o anúncio seguiria com o valor antigo sem aviso.
//
// O `descarregar()` existe porque debounce e navegação brigam: quem digita e clica em "Avançar" no
// mesmo segundo tem uma gravação ainda no timer. Ele dispara tudo o que está pendente e devolve uma
// promessa que só resolve quando as filas esvaziam.

const DEBOUNCE_MS = 600;

export type StatusSalvamento = "salvando" | "salvo" | "erro";

type Corpo = {
  atributos?: { id_atributo: number; valor: string }[];
  custo_produto?: number | null;
  embalagem?: Record<string, number | null>;
};

type Pendencia = {
  idProduto: number;
  corpo: Corpo;
  // Texto que o campo mostra e que o servidor está confirmando — é para ele que o rollback volta
  // depois de uma gravação bem-sucedida.
  valor: string;
  reverter: (valorAnterior: string) => void;
};

export function chaveAtributo(idProduto: number, idAtributo: number) {
  return `${idProduto}:atributo:${idAtributo}`;
}

export function chaveCusto(idProduto: number) {
  return `${idProduto}:custo`;
}

export function chaveEmbalagem(idProduto: number, campo: string) {
  return `${idProduto}:embalagem:${campo}`;
}

export function useAutoSalvarDadosProduto(aoSalvar?: (idProduto: number) => void) {
  const [status, setStatus] = useState<Record<string, StatusSalvamento>>({});

  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const pendentes = useRef(new Map<string, Pendencia>());
  // Última versão que o servidor confirmou, por campo — é para ela que o rollback volta.
  const confirmados = useRef(new Map<string, string>());
  // Uma promessa por produto, encadeada, para serializar os PATCH do mesmo produto.
  const filas = useRef(new Map<number, Promise<void>>());
  const montado = useRef(true);

  // O callback é recriado a cada render do componente; guardá-lo num ref (atualizado em efeito,
  // nunca durante o render) deixa `enviar` estável sem congelar uma versão antiga dele.
  const aoSalvarRef = useRef(aoSalvar);
  useEffect(() => {
    aoSalvarRef.current = aoSalvar;
  }, [aoSalvar]);

  const enviar = useCallback(async (chave: string, pendencia: Pendencia) => {
    const { idProduto, corpo, valor, reverter } = pendencia;
    if (montado.current) setStatus((prev) => ({ ...prev, [chave]: "salvando" }));

    try {
      const res = await fetch(`/api/produtos/${idProduto}/dados-anuncio`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(corpo),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Erro ao salvar no produto.");

      confirmados.current.set(chave, valor);
      if (montado.current) setStatus((prev) => ({ ...prev, [chave]: "salvo" }));
      aoSalvarRef.current?.(idProduto);
    } catch (err) {
      // O valor confirmado pode não existir ainda se a primeira gravação do campo já falhou; nesse
      // caso o campo volta a vazio, que é o que o banco de fato tem.
      reverter(confirmados.current.get(chave) ?? "");
      if (montado.current) setStatus((prev) => ({ ...prev, [chave]: "erro" }));
      toast.error(err instanceof Error ? err.message : "Erro ao salvar no produto.");
    }
  }, []);

  const enfileirar = useCallback((chave: string, pendencia: Pendencia) => {
    const anterior = filas.current.get(pendencia.idProduto) ?? Promise.resolve();
    const proxima = anterior.then(
      () => enviar(chave, pendencia),
      () => enviar(chave, pendencia),
    );
    filas.current.set(pendencia.idProduto, proxima);
  }, [enviar]);

  const disparar = useCallback((chave: string) => {
    const timer = timers.current.get(chave);
    if (timer) {
      clearTimeout(timer);
      timers.current.delete(chave);
    }
    const pendencia = pendentes.current.get(chave);
    if (!pendencia) return;
    pendentes.current.delete(chave);
    enfileirar(chave, pendencia);
  }, [enfileirar]);

  const agendar = useCallback((chave: string, pendencia: Pendencia, valorConfirmado: string) => {
    if (!confirmados.current.has(chave)) confirmados.current.set(chave, valorConfirmado);
    pendentes.current.set(chave, pendencia);

    const anterior = timers.current.get(chave);
    if (anterior) clearTimeout(anterior);
    timers.current.set(chave, setTimeout(() => disparar(chave), DEBOUNCE_MS));
  }, [disparar]);

  const descarregar = useCallback(async () => {
    for (const chave of [...pendentes.current.keys()]) disparar(chave);
    await Promise.allSettled([...filas.current.values()]);
  }, [disparar]);

  useEffect(() => {
    const naFila = pendentes.current;
    montado.current = true;
    return () => {
      montado.current = false;
      // Sair da tela não pode descartar o que estava no timer: dispara as gravações pendentes, que
      // seguem em voo mesmo depois do componente sumir.
      for (const chave of [...naFila.keys()]) disparar(chave);
    };
  }, [disparar]);

  return { status, agendar, descarregar };
}
