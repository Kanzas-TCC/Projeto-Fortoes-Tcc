import { ArrowLeft } from "@phosphor-icons/react";
import { useEffect } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Stepper } from "@/components/ui/stepper";
import Step3 from "../../components/AdsCreate/Step3";
import Step4 from "../../components/AdsCreate/Step4";
import { useAnuncioContext } from "@/Context/AdsContext";
import { useUnsavedChanges } from "@/Context/UnsavedChangesContext";
import Selecionar from "../../components/AdsCreate/Selecionar";
import Configurar from "../../components/AdsCreate/Configurar";

const STEPS = ["Selecionar", "Configurar", "Revisar", "Concluído"];

const AdsCreate = () => {
  const { currentStep, resetCriacao } = useAnuncioContext();
  const { setDirty } = useUnsavedChanges();

  useEffect(() => {
    return () => {
      resetCriacao();
      setDirty(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="px-4 py-6 md:p-8 pb-24 md:pb-8 flex-1 w-full mx-auto max-w-7xl">
      <div className="mb-4">
        <Link to="/anuncios">
          <Button variant="outline" size="icon" className="rounded-xl h-10 w-10">
            <ArrowLeft size={18} />
          </Button>
        </Link>
      </div>

      <Stepper steps={STEPS} step={currentStep} />

      {currentStep === 1 && <Selecionar />}
      {/* Escondido, não desmontado, enquanto a revisão está na tela: o formulário guarda o anúncio
          inteiro (fotos enviadas, preços, tabela de medidas) em estado local, e desmontá-lo fazia
          "Voltar e Editar" devolver a tela em branco. */}
      {(currentStep === 2 || currentStep === 3) && (
        <div className={currentStep === 2 ? undefined : "hidden"}>
          <Configurar />
        </div>
      )}
      {currentStep === 3 && <Step3 />}
      {currentStep === 4 && <Step4 />}
    </div>
  );
};

export default AdsCreate;
