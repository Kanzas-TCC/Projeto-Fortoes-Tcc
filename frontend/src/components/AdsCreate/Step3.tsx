import { useState } from "react";
import toast from "react-hot-toast";
import { ArrowClockwise, ArrowLeft, Package } from "@phosphor-icons/react";

import { Button } from "@/components/ui/button";
import { useAnuncioContext } from "@/Context/AdsContext";
import { useUnsavedChanges } from "@/Context/UnsavedChangesContext";

function fmt(n: number) {
  return "R$ " + n.toFixed(2).replace(".", ",");
}

const Step3 = () => {
  const { selecaoCriacao, dadosCriacao, setCurrentStep, criarAnuncio, modoHomologacao } = useAnuncioContext();
  const { setDirty } = useUnsavedChanges();
  const [publicando, setPublicando] = useState(false);

  const precos = !dadosCriacao
    ? []
    : dadosCriacao.tipo_origem_anuncio === "produto"
      ? [dadosCriacao.valor_venda_anuncio_item]
      : dadosCriacao.itens.map((i) => i.valor_venda_anuncio_item);
  const precoMin = precos.length > 0 ? Math.min(...precos) : 0;
  const precoMax = precos.length > 0 ? Math.max(...precos) : 0;

  if (!selecaoCriacao || !dadosCriacao) {
    return <p className="text-sm text-muted-foreground">Nenhum anúncio configurado. Volte e preencha os dados.</p>;
  }

  const quantidadeTotal = dadosCriacao.tipo_origem_anuncio === "produto"
    ? dadosCriacao.quantidade_anuncio_item
    : dadosCriacao.itens.reduce((acc, i) => acc + i.quantidade_anuncio_item, 0);

  async function publicar() {
    setPublicando(true);
    const toastId = toast.loading(modoHomologacao ? "Validando no Mercado Livre..." : "Publicando no Mercado Livre...");
    try {
      const resultado = await criarAnuncio(dadosCriacao!);

      // Em homologação nada foi publicado: não avança para a etapa "Concluído", que fala de um
      // anúncio no ar e oferece o link do anúncio que não existe.
      if ("homologacao" in resultado) {
        toast.success(resultado.mensagem, { id: toastId, duration: 8000 });
        return;
      }

      toast.success("Anúncio publicado com sucesso!", { id: toastId });

      // O anúncio subiu, mas a validação do ML apontou coisas que ele mudou sozinho (frete grátis
      // obrigatório, atributo ignorado). Um 201 não significa que tudo foi publicado como enviado.
      for (const aviso of resultado.avisos ?? []) {
        toast(aviso, { duration: 10000 });
      }

      setDirty(false);
      setCurrentStep(4);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao publicar anúncio.", { id: toastId });
    } finally {
      setPublicando(false);
    }
  }

  return (
    <div>
      {/* Preview card */}
      <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden mb-5">
        <div className="px-5 py-4 border-b border-border flex items-center justify-between">
          <div>
            <div className="text-sm font-bold text-foreground">Prévia do Anúncio</div>
            <div className="text-xs text-muted-foreground mt-0.5">Como aparecerá no Mercado Livre</div>
          </div>
          <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${dadosCriacao.tipo_anuncio === "premium" ? "bg-warning text-warning-foreground" : "bg-muted text-muted-foreground"}`}>
            {dadosCriacao.tipo_anuncio === "premium" ? "Premium" : "Clássico"}
          </span>
        </div>
        <div className="p-6">
          <div className="flex flex-col sm:flex-row gap-5 items-start">
            <div className="w-full sm:w-36 h-36 rounded-xl bg-muted border border-border flex-shrink-0 overflow-hidden">
              {dadosCriacao.imagens[0] ? (
                <img src={dadosCriacao.imagens[0].url_imagem} alt="" className="h-full w-full object-cover" />
              ) : (
                <div className="h-full w-full flex items-center justify-center">
                  <Package className="w-10 h-10 text-border" strokeWidth={1.5} />
                </div>
              )}
            </div>
            <div className="flex-1 min-w-0">
              <h3 className="text-sm font-semibold text-foreground leading-snug mb-1">{dadosCriacao.titulo_anuncio}</h3>
              {/* O título publicado não é este: o ML o compõe a partir deste nome mais os atributos
                  de variação do item (cor, tamanho). Dizer isso aqui evita a impressão de que o
                  anúncio saiu com o título errado quando o ML acrescenta a variação no fim. */}
              <p className="text-xs text-muted-foreground mb-2">
                O Mercado Livre acrescenta cor e tamanho ao final deste nome para formar o título.
              </p>
              <div className="text-2xl font-black text-foreground mb-3">
                {precoMin === precoMax ? fmt(precoMin) : `${fmt(precoMin)} – ${fmt(precoMax)}`}
              </div>
              <div className="flex flex-wrap gap-2 mb-3">
                <span className="px-2.5 py-1 bg-muted border border-border rounded-lg text-xs text-muted-foreground">
                  {quantidadeTotal} un. disponíveis
                </span>
                {dadosCriacao.tipo_origem_anuncio === "familia" && (
                  <span className="px-2.5 py-1 bg-muted border border-border rounded-lg text-xs text-muted-foreground">
                    {dadosCriacao.itens.length} anúncios (um por variação)
                  </span>
                )}
              </div>
              {dadosCriacao.descricao_anuncio && (
                <p className="text-xs text-muted-foreground leading-relaxed line-clamp-3">{dadosCriacao.descricao_anuncio}</p>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Navigation */}
      <div className="flex items-center justify-between">
        <Button variant="outline" disabled={publicando} onClick={() => setCurrentStep(2)} className="px-5">
          <ArrowLeft data-icon="inline-start" />
          Voltar e Editar
        </Button>
        <Button disabled={publicando} onClick={publicar} size="lg" className="px-7">
          {publicando && <ArrowClockwise data-icon="inline-start" className="animate-spin" />}
          {publicando
            ? modoHomologacao ? "Validando..." : "Publicando..."
            : modoHomologacao ? "Validar no Mercado Livre" : "Publicar no Mercado Livre"}
        </Button>
      </div>
    </div>
  );
};

export default Step3;
