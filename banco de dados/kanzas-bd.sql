create database if not exists kanzas_bd
    default character set utf8mb4
    default collate utf8mb4_unicode_ci;

use kanzas_bd;

-- ==========================================
-- Configuracao do sistema
-- ==========================================

-- Configuracao monoregistro do sistema local.
-- Senha admin e codigo de recuperacao devem ser salvos como hash Argon2.
-- Credenciais da aplicacao do Mercado Livre (client id, client secret e redirect uri)
-- ficam aqui e sao cadastradas pela tela de Configuracoes, nunca por variavel de ambiente.
-- O client secret e guardado criptografado com APP_ENCRYPTION_KEY.
-- Token Mercado Livre fica separado em token_mercado_livre por ter ciclo OAuth proprio.
create table configuracao_sistema (
    id_configuracao_sistema tinyint primary key,
    admin_senha_configuracao_sistema varchar(255) not null,
    codigo_recuperacao_configuracao_sistema varchar(255) null,
    client_id_ml_configuracao_sistema varchar(100) null,
    client_secret_ml_configuracao_sistema text null,
    redirect_uri_ml_configuracao_sistema varchar(255) null,
    -- Modo homologacao: criar anuncio so valida no ML (POST /items/validate) e nao publica nada.
    modo_homologacao_ml_configuracao_sistema boolean not null default false,

    constraint chk_configuracao_sistema_id
        check (id_configuracao_sistema = 1)
);

-- ==========================================
-- Catalogo
-- ==========================================

-- Familia agrupa produtos equivalentes no cadastro interno.
-- Produto sem familia continua sendo tratado como produto individual.
create table familia (
    id_familia int auto_increment primary key,
    nome_familia varchar(255) not null,

    unique key uk_familia_nome (nome_familia)
);

-- Categoria define o tipo do produto e quais atributos ele pode usar.
create table categoria (
    id_categoria int auto_increment primary key,
    codigo_categoria_ml varchar(55) null,
    nome_categoria varchar(120) not null,

    unique key uk_categoria_nome (nome_categoria)
);

-- Produto representa uma variação real do estoque, com SKU e quantidade próprios.
-- Quando id_familia for null, o produto pode ser anunciado individualmente.
-- Ex: "Nike Air Force azul 40" e "Nike Air Force azul 42" são produtos diferentes.
create table produto (
    id_produto int auto_increment primary key,
    id_familia int null,
    id_categoria int not null,
    nome_produto varchar(255) not null,
    quantidade_produto int not null default 0,
    custo_produto decimal(10,2) not null default 0.00,
    sku_produto varchar(80) not null,
    gtin_produto varchar(14),
    ncm_produto varchar(8),
    cest_produto varchar(7),
    -- Medidas do pacote pronto para envio (caixa, saco ou envelope), em cm, e peso em gramas. Sao
    -- do produto fisico, nao da categoria: o
    -- Mercado Envios as exige na publicacao (SELLER_PACKAGE_HEIGHT/WIDTH/LENGTH/WEIGHT) e o ML nao
    -- as marca como required na categoria, entao o erro so aparecia na hora de anunciar.
    -- Null = ainda nao medido; a publicacao cobra as quatro.
    altura_embalagem_produto decimal(10,2) null,
    largura_embalagem_produto decimal(10,2) null,
    comprimento_embalagem_produto decimal(10,2) null,
    peso_embalagem_produto decimal(10,2) null,

    unique key uk_produto_sku (sku_produto),
    key idx_produto_familia (id_familia),
    key idx_produto_categoria (id_categoria),
    key idx_produto_gtin (gtin_produto),

    constraint fk_produto_familia
        foreign key (id_familia)
        references familia(id_familia)
        on delete set null
        on update cascade,

    constraint fk_produto_categoria
        foreign key (id_categoria)
        references categoria(id_categoria)
        on delete restrict
        on update cascade,

    constraint chk_produto_quantidade
        check (quantidade_produto >= 0),

    constraint chk_produto_custo
        check (custo_produto >= 0),

    constraint chk_produto_embalagem
        check (
            (altura_embalagem_produto is null or altura_embalagem_produto > 0) and
            (largura_embalagem_produto is null or largura_embalagem_produto > 0) and
            (comprimento_embalagem_produto is null or comprimento_embalagem_produto > 0) and
            (peso_embalagem_produto is null or peso_embalagem_produto > 0)
        )
);

-- ==========================================
-- Atributos de produto
-- ==========================================

-- Unidade padroniza medidas usadas em opções ou valores livres, como ml e kg.
create table unidade (
    id_unidade int auto_increment primary key,
    nome_unidade varchar(40) not null,

    unique key uk_unidade_nome (nome_unidade)
);

-- Atributo é uma característica reutilizável, como Cor, Tamanho ou Volume.
-- id_unidade define a unidade de medida padrão do atributo quando aplicável.
create table atributo (
    id_atributo int auto_increment primary key,
    codigo_atributo_ml varchar(40) null,
    nome_atributo varchar(120) not null,
    id_unidade int null,

    unique key uk_atributo_nome (nome_atributo),
    key idx_atributo_unidade (id_unidade),

    constraint fk_atributo_unidade
        foreign key (id_unidade)
        references unidade(id_unidade)
        on delete set null
        on update cascade
);

-- Liga categorias a atributos e define regras de preenchimento/exibição.
create table categoria_atributo (
    id_categoria_atributo int auto_increment primary key,
    id_categoria int not null,
    id_atributo int not null,
    obrigatorio_categoria_atributo boolean not null default false,
    -- Quem pode variar quem decide e o Mercado Livre: e a tag allow_variations do atributo na
    -- categoria, gravada na importacao. Marcar como variacao um atributo que o ML nao aceita
    -- variando nao da erro na publicacao: os itens sobem soltos, sem virar uma familia.
    permite_variacao_categoria_atributo boolean not null default false,
    -- Dos que podem variar, quais de fato diferenciam as familias deste vendedor (escolha manual).
    variante_categoria_atributo boolean not null default false,
    ordem_categoria_atributo int not null default 0,

    unique key uk_categoria_atributo (id_categoria, id_atributo),
    key idx_categoria_atributo_atributo (id_atributo),

    constraint fk_categoria_atributo_categoria
        foreign key (id_categoria)
        references categoria(id_categoria)
        on delete cascade
        on update cascade,

    constraint fk_categoria_atributo_atributo
        foreign key (id_atributo)
        references atributo(id_atributo)
        on delete restrict
        on update cascade
);

-- Opção cadastrada de um atributo, como Azul, Preto, 40 ou 75 ml.
create table atributo_opcao (
    id_atributo_opcao int auto_increment primary key,
    id_atributo int not null,
    id_unidade int null,
    valor_atributo_opcao varchar(120) not null,

    unique key uk_atributo_opcao_valor (id_atributo, valor_atributo_opcao, id_unidade),
    key idx_atributo_opcao_unidade (id_unidade),

    constraint fk_atributo_opcao_atributo
        foreign key (id_atributo)
        references atributo(id_atributo)
        on delete cascade
        on update cascade,

    constraint fk_atributo_opcao_unidade
        foreign key (id_unidade)
        references unidade(id_unidade)
        on delete restrict
        on update cascade
);

-- Valor efetivo de um atributo em um produto.
-- Aceita opção cadastrada ou valor livre, para manter o modelo flexível.
-- Regra obrigatória da aplicação:
-- id_atributo_opcao deve ser preenchido ou valor_produto_atributo_opcao deve ser preenchido.
create table produto_atributo_opcao (
    id_produto_atributo_opcao int auto_increment primary key,
    id_produto int not null,
    id_atributo int not null,
    id_atributo_opcao int null,
    id_unidade int null,
    valor_produto_atributo_opcao varchar(255) null,

    unique key uk_produto_atributo (id_produto, id_atributo),
    key idx_produto_atributo_atributo (id_atributo),
    key idx_produto_atributo_opcao (id_atributo_opcao),
    key idx_produto_atributo_unidade (id_unidade),

    constraint fk_produto_atributo_produto
        foreign key (id_produto)
        references produto(id_produto)
        on delete cascade
        on update cascade,

    constraint fk_produto_atributo_atributo
        foreign key (id_atributo)
        references atributo(id_atributo)
        on delete restrict
        on update cascade,

    constraint fk_produto_atributo_opcao
        foreign key (id_atributo_opcao)
        references atributo_opcao(id_atributo_opcao)
        on delete restrict
        on update cascade,

    constraint fk_produto_atributo_unidade
        foreign key (id_unidade)
        references unidade(id_unidade)
        on delete restrict
        on update cascade
);

-- ==========================================
-- Anuncios no Mercado Livre
-- ==========================================

-- Anuncio representa a publicação geral no Mercado Livre.
-- Pode nascer de uma familia ou de um produto individual.
-- Pode ser importado sem vínculo interno quando id_familia e id_produto forem null.
-- Regras obrigatórias da aplicação:
-- tipo_origem_anuncio = 'produto' exige id_produto preenchido e id_familia null.
-- tipo_origem_anuncio = 'familia' exige id_familia preenchido e id_produto null.
-- tipo_origem_anuncio = 'importado' exige id_familia null e id_produto null.
create table anuncio (
    id_anuncio int auto_increment primary key,
    tipo_origem_anuncio enum('produto', 'familia', 'importado') not null,
    id_familia int null,
    id_produto int null,
    codigo_anuncio varchar(80) not null,
    titulo_anuncio varchar(255) not null,
    tipo_anuncio enum('classico', 'premium') not null,
    descricao_anuncio text null,
    status_anuncio enum('rascunho', 'ativo', 'pausado', 'encerrado') not null default 'rascunho',
    permalink_anuncio varchar(500) null,

    unique key uk_anuncio_codigo (codigo_anuncio),
    key idx_anuncio_familia (id_familia),
    key idx_anuncio_produto (id_produto),

    constraint fk_anuncio_familia
        foreign key (id_familia)
        references familia(id_familia)
        on delete set null
        on update cascade,

    constraint fk_anuncio_produto
        foreign key (id_produto)
        references produto(id_produto)
        on delete set null
        on update cascade
);

-- Anuncio_item representa cada variação publicada dentro de um anúncio.
-- Pode existir sem produto interno, como ocorre em anúncios importados do Mercado Livre.
create table anuncio_item (
    id_anuncio_item int auto_increment primary key,
    id_anuncio int not null,
    id_produto int null,
    codigo_anuncio_item varchar(80) not null,
    nome_anuncio_item varchar(255) null,
    valor_venda_anuncio_item decimal(10,2) not null,
    quantidade_anuncio_item int not null default 0,
    status_anuncio_item enum('ativo', 'pausado', 'encerrado') not null default 'ativo',
    atributos_anuncio_item json null,
    -- Link público do MLB no Mercado Livre (como o comprador vê), devolvido pela própria API em
    -- "permalink". Cada MLB tem o seu — inclusive dentro da mesma família — por isso é por item,
    -- não no anúncio-pai.
    permalink_anuncio_item varchar(500) null,
    -- Silencia o aviso de "vendido sem custo" para este anúncio. Existe porque boa parte dos
    -- pedidos vem de anúncios que nunca terão produto do sistema vinculado (encerrados, de fora do
    -- catálogo interno): sem poder dispensar um a um, o aviso do financeiro fica permanente e o
    -- usuário para de ler justamente o que deveria chamar atenção.
    ignorar_custo_anuncio_item boolean not null default false,
    -- Tabela de medidas (guia de tamanhos) do Mercado Livre usada na publicacao deste item.
    -- Categoria de moda so publica com os dois: SIZE_GRID_ID no anuncio e SIZE_GRID_ROW_ID na
    -- linha correspondente ao tamanho daquela variacao (formato "<chart_id>:<n>"). Ficam por item
    -- porque cada variacao aponta para uma linha diferente da mesma grade. Null fora de moda.
    codigo_grade_ml varchar(40) null,
    codigo_linha_grade_ml varchar(50) null,

    unique key uk_anuncio_item_codigo (id_anuncio, codigo_anuncio_item),
    key idx_anuncio_item_produto (id_produto),

    constraint fk_anuncio_item_anuncio
        foreign key (id_anuncio)
        references anuncio(id_anuncio)
        on delete cascade
        on update cascade,

    constraint fk_anuncio_item_produto
        foreign key (id_produto)
        references produto(id_produto)
        on delete set null
        on update cascade,

    constraint chk_anuncio_item_valor
        check (valor_venda_anuncio_item >= 0),

    constraint chk_anuncio_item_quantidade
        check (quantidade_anuncio_item >= 0)
);

-- Configuração global da integração OAuth com o Mercado Livre.
-- O sistema é monousuário então a autorização é responsabilidade do backend.
-- Regra obrigatória da aplicação:
-- Deve existir no máximo um registro, identificado por id_token_mercado_livre = 1, sempre que o token atualizar o registro deve ser atualizado também, não adicionar o novo token como uma linha nova.
create table token_mercado_livre (
    id_token_mercado_livre int primary key,
    id_usuario_token_mercado_livre bigint null,
    access_key_token_mercado_livre text null,
    refresh_key_token_mercado_livre text null,
    tipo_token_mercado_livre varchar(50) null,
    escopo_token_mercado_livre text null,
    data_expiracao_token_mercado_livre datetime null,
    status_token_mercado_livre enum('desconectado', 'conectado', 'erro') not null default 'desconectado',
    constraint chk_token_mercado_livre_id
        check (id_token_mercado_livre = 1)
);

-- Tabela de medidas preferida de uma modelagem. O vinculo real do anuncio com a tabela do Mercado
-- Livre e anuncio_item.codigo_grade_ml (o que foi publicado); esta tabela guarda so a sugestao para
-- o proximo anuncio, porque a modelagem e que manda nas medidas: uma skinny 40 e uma wide leg 40
-- tem larguras diferentes, entao cada modelagem quer a sua tabela.
--
-- A modelagem e a familia, quando o produto pertence a uma, e o proprio produto quando ele e
-- avulso. Por isso uma linha aponta para familia OU para produto, nunca para os dois, em vez de uma
-- coluna em cada tabela: assim a regra de resolucao fica num lugar so.
--
-- O ou-exclusivo nao tem CHECK porque o MariaDB 11.4 recusa CHECK sobre coluna de chave estrangeira
-- com acao em cascata (erro 1901), e a cascata vale mais aqui: apagada a familia ou o produto, a
-- sugestao tem de ir junto, senao sobra apontando para quem nao existe mais. Quem garante o
-- ou-exclusivo e o unico caminho de escrita, salvarGradePreferida() em services/anuncios.ts, que
-- preenche uma coluna so.
-- Anuncio importado do ML nao entra aqui — ele nao vai ser criado de novo, entao nao ha o que
-- sugerir; o que ele tem e a grade que o proprio ML devolve, gravada em anuncio_item.
create table grade_preferida_ml (
    id_grade_preferida_ml int auto_increment primary key,
    id_familia int null,
    id_produto int null,
    -- Dominio de catalogo do ML ("MLB-PANTS"): a preferencia so vale dentro dele. Se a categoria do
    -- produto mudar de dominio, a sugestao antiga simplesmente nao e encontrada.
    dominio_ml varchar(60) not null,
    codigo_grade_ml varchar(40) not null,

    unique key uk_grade_preferida_familia (id_familia, dominio_ml),
    unique key uk_grade_preferida_produto (id_produto, dominio_ml),

    constraint fk_grade_preferida_familia
        foreign key (id_familia)
        references familia(id_familia)
        on delete cascade
        on update cascade,

    constraint fk_grade_preferida_produto
        foreign key (id_produto)
        references produto(id_produto)
        on delete cascade
        on update cascade
);

-- Imagem pertence ao item anunciado, não ao cadastro interno do produto.
create table imagem (
    id_imagem int auto_increment primary key,
    id_anuncio_item int not null,
    url_imagem varchar(500) not null,
    ordem_exibicao_imagem int not null default 0,

    key idx_imagem_anuncio_item (id_anuncio_item),

    constraint fk_imagem_anuncio_item
        foreign key (id_anuncio_item)
        references anuncio_item(id_anuncio_item)
        on delete cascade
        on update cascade
);

-- Regra de negócio: cada anuncio_item deve ter pelo menos uma imagem.
-- Essa obrigatoriedade deve ser validada no fluxo da aplicação ao publicar ou ativar o anúncio.

-- ==========================================
-- Entrada de estoque
-- ==========================================

-- Entrada_estoque registra a origem da entrada: NF-e ou cadastro manual.
-- Regras obrigatórias da aplicação:
-- origem_entrada_estoque = 'NFE' exige chave_nfe_entrada_estoque preenchida.
-- origem_entrada_estoque = 'MANUAL' permite chave_nfe_entrada_estoque null.
create table entrada_estoque (
    id_entrada_estoque int auto_increment primary key,
    origem_entrada_estoque enum('NFE', 'MANUAL') not null,
    chave_nfe_entrada_estoque varchar(44) null,
    fornecedor_entrada_estoque varchar(255) not null,
    data_entrada_estoque datetime not null default current_timestamp,
    observacao_entrada_estoque text not null,

    unique key uk_entrada_estoque_chave_nfe (chave_nfe_entrada_estoque)
);

-- Entrada_estoque_item registra quais produtos entraram, em qual quantidade e custo.
create table entrada_estoque_item (
    id_entrada_estoque_item int auto_increment primary key,
    id_entrada_estoque int not null,
    id_produto int not null,
    quantidade_entrada_estoque_item int not null,
    custo_unitario_entrada_item decimal(10,2) not null,

    key idx_entrada_item_entrada (id_entrada_estoque),
    key idx_entrada_item_produto (id_produto),

    constraint fk_entrada_item_entrada
        foreign key (id_entrada_estoque)
        references entrada_estoque(id_entrada_estoque)
        on delete cascade
        on update cascade,

    constraint fk_entrada_item_produto
        foreign key (id_produto)
        references produto(id_produto)
        on delete restrict
        on update cascade,

    constraint chk_entrada_item_quantidade
        check (quantidade_entrada_estoque_item > 0),

    constraint chk_entrada_item_custo
        check (custo_unitario_entrada_item >= 0)
);

-- ==========================================
-- Vendas
-- ==========================================

-- Venda representa o pedido recebido do Mercado Livre.
-- Regra obrigatória da aplicação (#38): baixa_estoque_aplicada_venda vira true na primeira
-- sincronização que decrementa o estoque a partir dessa venda, e nunca mais depois disso — evita
-- baixa duplicada ao rodar o sync de novo sobre um pedido já processado.
create table venda (
    id_venda int auto_increment primary key,
    cod_venda varchar(80) not null,
    -- Nulo quando o pedido do ML não trouxe endereço de entrega completo (nem todo pedido expõe
    -- receiver_address em /orders/search — ver documentação/referencias-api-mercado-livre).
    estado_venda varchar(2) null,
    cidade_venda varchar(100) null,
    data_venda datetime not null,
    valor_total_venda decimal(10,2) not null,
    status_venda enum('pago', 'cancelado') not null default 'pago',
    baixa_estoque_aplicada_venda boolean not null default false,
    -- Comprador do pedido: nickname é público e quase sempre vem; nome completo depende do
    -- cadastro do comprador no ML e pode faltar (privacidade) — por isso os dois, separados.
    nome_comprador_venda varchar(150) null,
    apelido_comprador_venda varchar(60) null,

    unique key uk_venda_codigo (cod_venda),
    key idx_venda_data (data_venda),
    key idx_venda_estado_cidade (estado_venda, cidade_venda),
    key idx_venda_status (status_venda),

    constraint chk_venda_valor_total
        check (valor_total_venda >= 0)
);

-- Venda_item registra cada item vendido e aponta para o item anunciado.
create table venda_item (
    id_venda_item int auto_increment primary key,
    id_venda int not null,
    id_anuncio_item int not null,
    quantidade_venda_item int not null,
    valor_venda_item decimal(10,2) not null,
    custo_venda_item decimal(10,2) null,

    -- Evita duplicar o item ao rodar o sync de novo sobre o mesmo pedido.
    unique key uk_venda_item_venda_anuncio_item (id_venda, id_anuncio_item),
    key idx_venda_item_venda (id_venda),
    key idx_venda_item_anuncio_item (id_anuncio_item),

    constraint fk_venda_item_venda
        foreign key (id_venda)
        references venda(id_venda)
        on delete cascade
        on update cascade,

    constraint fk_venda_item_anuncio_item
        foreign key (id_anuncio_item)
        references anuncio_item(id_anuncio_item)
        on delete restrict
        on update cascade,

    constraint chk_venda_item_quantidade
        check (quantidade_venda_item > 0),

    constraint chk_venda_item_valor
        check (valor_venda_item >= 0),

    constraint chk_venda_item_custo
        check (custo_venda_item is null or custo_venda_item >= 0)
);

-- Auditoria das notificações (webhooks) recebidas do Mercado Livre em
-- POST /api/integracoes/mercado-livre/eventos (issue #43). O ML não garante entrega única nem
-- ordem, e pode reenviar a mesma notificação — guardar o payload bruto e o resultado de cada
-- tentativa é o que permite investigar reentrega/duplicidade depois, sem depender de log de
-- aplicação (que gira).
create table notificacao_mercado_livre (
    id_notificacao_mercado_livre int auto_increment primary key,
    -- "_id" do payload do ML; não é unique porque o próprio ML pode reenviar a mesma notificação.
    codigo_notificacao_mercado_livre varchar(80) not null,
    topico_notificacao_mercado_livre varchar(40) not null,
    recurso_notificacao_mercado_livre varchar(255) not null,
    payload_notificacao_mercado_livre json not null,
    status_notificacao_mercado_livre enum('processada', 'ignorada', 'erro') not null,
    detalhe_notificacao_mercado_livre text null,
    recebida_em_notificacao_mercado_livre datetime not null default current_timestamp,

    key idx_notificacao_ml_topico (topico_notificacao_mercado_livre),
    key idx_notificacao_ml_recebida (recebida_em_notificacao_mercado_livre)
);
