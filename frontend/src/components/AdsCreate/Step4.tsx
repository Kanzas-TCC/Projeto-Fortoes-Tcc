import { useNavigate } from "react-router-dom";
import { ArrowRight, CheckCircle, Plus } from "@phosphor-icons/react";

import { Button } from "@/components/ui/button";
import { useAnuncioContext } from "@/Context/AdsContext";

const Step4 = () => {
  const { anuncioCriado, resetCriacao } = useAnuncioContext();
  const navigate = useNavigate();

  if (!anuncioCriado) {
    return <p className="text-sm text-muted-foreground">Nenhum anúncio publicado ainda.</p>;
  }

  function criarNovo() {
    resetCriacao();
  }

  return (
    <div className="bg-card rounded-2xl border border-border shadow-sm overflow-hidden">
      <div className="text-center px-8 py-16">

        {/* Success icon */}
        <div className="w-20 h-20 rounded-full bg-primary/10 flex items-center justify-center mx-auto mb-5">
          <CheckCircle className="w-10 h-10 text-primary" />
        </div>

        <div className="text-2xl font-bold text-foreground mb-2">Anúncio publicado com sucesso!</div>
        <p className="text-md text-muted-foreground max-w-md mx-auto mb-4 leading-relaxed">
          "{anuncioCriado.titulo_anuncio}" foi criado com sucesso na sua conta do Mercado Livre.
        </p>

        {/* ML ID badge */}
        <div className="inline-flex items-center gap-2 bg-muted border border-border rounded-lg px-4 py-2 mb-8">
          <span className="text-sm text-muted-foreground font-medium">ID do anúncio:</span>
          <span className="font-mono text-sm font-bold text-foreground/80">{anuncioCriado.codigo_anuncio}</span>
        </div>

        {/* Actions */}
        <div className="flex gap-3 justify-center flex-wrap">
          <Button onClick={criarNovo} className="px-5">
            <Plus data-icon="inline-start" />
            Criar Novo Anúncio
          </Button>
          {anuncioCriado.permalink_anuncio && (
            <Button variant="outline" asChild className="px-5">
              <a href={anuncioCriado.permalink_anuncio} target="_blank" rel="noopener noreferrer">
                Ver no Mercado Livre
              </a>
            </Button>
          )}
          <Button variant="outline" onClick={() => { resetCriacao(); navigate("/anuncios"); }} className="px-5">
            Ver Todos os Anúncios
            <ArrowRight data-icon="inline-end" />
          </Button>
        </div>

      </div>
    </div>
  );
};

export default Step4;
