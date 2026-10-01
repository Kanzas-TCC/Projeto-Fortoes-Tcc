export type ConfiguracaoSistema = {
    id_configuracao_sistema: number;
    admin_senha_configuracao_sistema: string;
    codigo_recuperacao_configuracao_sistema: string | null;
    client_id_ml_configuracao_sistema: string | null;
    client_secret_ml_configuracao_sistema: string | null;
    redirect_uri_ml_configuracao_sistema: string | null;
    modo_homologacao_ml_configuracao_sistema: boolean | number;
};

// Nunca devolve segredo ao frontend: só informa se ele já está cadastrado.
export type CredenciaisMLPublicas = {
    clientId: string | null;
    clientSecretConfigurado: boolean;
    redirectUri: string | null;
};

export type StatusMercadoLivre = {
    status: "desconectado" | "conectado" | "erro";
    idUsuario: number | null;
    dataExpiracao: Date | string | null;
    // Se a conta já esteve conectada alguma vez. Separa "ainda não integrou" (instalação nova, que
    // o onboarding atende) de "integrou e agora está fora do ar" — só o segundo caso é problema, e
    // só nele a tela avisa e bloqueia.
    jaIntegrado: boolean;
};

export type ConfiguracaoPublicaSistema = {
    mercadoLivre: StatusMercadoLivre;
    modoHomologacaoML: boolean;
};
