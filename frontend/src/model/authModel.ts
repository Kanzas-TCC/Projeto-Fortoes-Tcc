export interface AuthContextModel {
  handleLogin: () => void;
  setSenha: React.Dispatch<React.SetStateAction<string>>;
  senha: string;
  session: boolean | null;
  setSession: React.Dispatch<React.SetStateAction<boolean | null>>;
  logout: () => void;
  verificaCodigoRecuperacao:(codigo: string, e: React.FormEvent<HTMLFormElement>) => Promise<void>;
  setAlterarSenha: React.Dispatch<React.SetStateAction<boolean>>,
  alterarSenha: boolean;
  salvaNovaSenha: (confirmacaoSenha: string, e: React.FormEvent<HTMLFormElement>)=> Promise<void>;
  tempoEspera: number;
}
