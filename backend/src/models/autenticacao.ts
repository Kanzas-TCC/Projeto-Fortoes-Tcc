// TIPAGENS DO SERVICE

export type DadosLogin = {
  usuario?: string;
  email?: string;
  senha?: string;
};

export type DadosAlteracaoSenha = {
  senhaAtual?: string;
  novaSenha?: string;
};

export type UsuarioAutenticado = {
  id: string;
  nome: string;
  email: string | null;
  perfil: string;
  senhaPadraoAtiva?: boolean;
};

export type PayloadAutenticacao = {
  sub: string;
  nome: string;
  email: string | null;
  perfil: string;
};
