-- Tipos de estabelecimento por inteiro: hospedagem e creche por diária (com vagas por sala ou
-- baia, entrada e saída de fato, diário da estadia e pacotes de diárias), produtos com reserva
-- para retirar ou entrega da própria loja, e pagamento recebido no local com comprovante ou
-- justificativa. O perfil Proprietário passa a ser só da conta da empresa; a equipe com acesso
-- total usa o perfil Administrador.


-- CreateEnum
CREATE TYPE "cobranca_servico" AS ENUM ('POR_ATENDIMENTO', 'POR_DIARIA');

-- CreateEnum
CREATE TYPE "categoria_produto" AS ENUM ('ALIMENTACAO', 'PETISCO', 'HIGIENE', 'ACESSORIO', 'BRINQUEDO', 'MEDICAMENTO', 'OUTRO');

-- CreateEnum
CREATE TYPE "status_pedido" AS ENUM ('RESERVADO', 'SEPARADO', 'ENTREGUE', 'CANCELADO');

-- CreateEnum
CREATE TYPE "entrega_pedido" AS ENUM ('RETIRADA', 'ENTREGA_DA_LOJA');

-- AlterEnum
ALTER TYPE "metodo_pagamento" ADD VALUE 'DINHEIRO';

-- AlterTable
ALTER TABLE "agendamento" ADD COLUMN     "entrada_em" TIMESTAMPTZ(6),
ADD COLUMN     "estadia" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "pacote_id" UUID,
ADD COLUMN     "saida_em" TIMESTAMPTZ(6);

-- AlterTable
ALTER TABLE "empresa_enterprise" ADD COLUMN     "pagamento_antecipado" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "faz_entrega" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "regras_entrega" VARCHAR(500);

-- AlterTable
ALTER TABLE "item_atendimento" ADD COLUMN     "produto_id" UUID,
ALTER COLUMN "servico_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "pagamento" ADD COLUMN     "comprovante_url" VARCHAR(2048),
ADD COLUMN     "justificativa" VARCHAR(500),
ADD COLUMN     "no_local" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "pacote_id" UUID,
ADD COLUMN     "pedido_id" UUID,
ADD COLUMN     "registrado_por_id" UUID,
ALTER COLUMN "pagador_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "recurso" ADD COLUMN     "capacidade" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "servico" ADD COLUMN     "cobranca" "cobranca_servico" NOT NULL DEFAULT 'POR_ATENDIMENTO';

-- AlterTable
ALTER TABLE "solicitacao_servico" ADD COLUMN     "diarias" INTEGER;

-- CreateTable
CREATE TABLE "produto" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "nome" VARCHAR(120) NOT NULL,
    "descricao" TEXT,
    "categoria" "categoria_produto" NOT NULL,
    "preco" DECIMAL(12,2) NOT NULL,
    "foto_url" VARCHAR(2048),
    "estoque" INTEGER,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "excluido_em" TIMESTAMPTZ(6),
    "empresa_id" UUID NOT NULL,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "produto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pedido" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "codigo" VARCHAR(16) NOT NULL,
    "status" "status_pedido" NOT NULL DEFAULT 'RESERVADO',
    "entrega" "entrega_pedido" NOT NULL DEFAULT 'RETIRADA',
    "endereco_entrega" VARCHAR(255),
    "observacao" VARCHAR(500),
    "total" DECIMAL(12,2) NOT NULL,
    "empresa_id" UUID NOT NULL,
    "tutor_id" UUID,
    "cliente_id" UUID,
    "pet_id" UUID,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pedido_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "item_pedido" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "quantidade" INTEGER NOT NULL,
    "valor_unitario" DECIMAL(12,2) NOT NULL,
    "pedido_id" UUID NOT NULL,
    "produto_id" UUID NOT NULL,

    CONSTRAINT "item_pedido_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pacote_diarias" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "diarias_total" INTEGER NOT NULL,
    "diarias_usadas" INTEGER NOT NULL DEFAULT 0,
    "valor" DECIMAL(12,2) NOT NULL,
    "valido_ate" DATE,
    "cancelado_em" TIMESTAMPTZ(6),
    "empresa_id" UUID NOT NULL,
    "servico_id" UUID NOT NULL,
    "pet_id" UUID NOT NULL,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pacote_diarias_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "registro_estadia" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "texto" VARCHAR(1000) NOT NULL,
    "foto_url" VARCHAR(2048),
    "agendamento_id" UUID NOT NULL,
    "autor_id" UUID NOT NULL,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "registro_estadia_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ix_produto_empresa" ON "produto"("empresa_id", "ativo");

-- CreateIndex
CREATE UNIQUE INDEX "pedido_codigo_key" ON "pedido"("codigo");

-- CreateIndex
CREATE INDEX "ix_pedido_empresa" ON "pedido"("empresa_id", "criado_em" DESC);

-- CreateIndex
CREATE INDEX "ix_pacote_diarias_pet" ON "pacote_diarias"("pet_id");

-- CreateIndex
CREATE INDEX "ix_registro_estadia_agendamento" ON "registro_estadia"("agendamento_id", "criado_em");

-- AddForeignKey
ALTER TABLE "agendamento" ADD CONSTRAINT "fk_agendamento_pacote_id" FOREIGN KEY ("pacote_id") REFERENCES "pacote_diarias"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "item_atendimento" ADD CONSTRAINT "fk_item_atendimento_produto_id" FOREIGN KEY ("produto_id") REFERENCES "produto"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "pagamento" ADD CONSTRAINT "fk_pagamento_pedido_id" FOREIGN KEY ("pedido_id") REFERENCES "pedido"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "pagamento" ADD CONSTRAINT "fk_pagamento_pacote_id" FOREIGN KEY ("pacote_id") REFERENCES "pacote_diarias"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "pagamento" ADD CONSTRAINT "fk_pagamento_registrado_por_id" FOREIGN KEY ("registrado_por_id") REFERENCES "usuario"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "produto" ADD CONSTRAINT "fk_produto_empresa_id" FOREIGN KEY ("empresa_id") REFERENCES "empresa_enterprise"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "pedido" ADD CONSTRAINT "fk_pedido_empresa_id" FOREIGN KEY ("empresa_id") REFERENCES "empresa_enterprise"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "pedido" ADD CONSTRAINT "fk_pedido_tutor_id" FOREIGN KEY ("tutor_id") REFERENCES "tutor"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "pedido" ADD CONSTRAINT "fk_pedido_cliente_id" FOREIGN KEY ("cliente_id") REFERENCES "cliente"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "pedido" ADD CONSTRAINT "fk_pedido_pet_id" FOREIGN KEY ("pet_id") REFERENCES "pet"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "item_pedido" ADD CONSTRAINT "fk_item_pedido_pedido_id" FOREIGN KEY ("pedido_id") REFERENCES "pedido"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "item_pedido" ADD CONSTRAINT "fk_item_pedido_produto_id" FOREIGN KEY ("produto_id") REFERENCES "produto"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "pacote_diarias" ADD CONSTRAINT "fk_pacote_diarias_empresa_id" FOREIGN KEY ("empresa_id") REFERENCES "empresa_enterprise"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "pacote_diarias" ADD CONSTRAINT "fk_pacote_diarias_servico_id" FOREIGN KEY ("servico_id") REFERENCES "servico"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "pacote_diarias" ADD CONSTRAINT "fk_pacote_diarias_pet_id" FOREIGN KEY ("pet_id") REFERENCES "pet"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "registro_estadia" ADD CONSTRAINT "fk_registro_estadia_agendamento_id" FOREIGN KEY ("agendamento_id") REFERENCES "agendamento"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "registro_estadia" ADD CONSTRAINT "fk_registro_estadia_autor_id" FOREIGN KEY ("autor_id") REFERENCES "usuario"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;


-- Regras que o Prisma não descreve
ALTER TABLE "recurso" ADD CONSTRAINT "ck_recurso_capacidade" CHECK ("capacidade" >= 1);
ALTER TABLE "solicitacao_servico" ADD CONSTRAINT "ck_solicitacao_diarias" CHECK ("diarias" IS NULL OR "diarias" >= 1);
ALTER TABLE "item_atendimento" ADD CONSTRAINT "ck_item_atendimento_servico_ou_produto" CHECK ("servico_id" IS NOT NULL OR "produto_id" IS NOT NULL);
ALTER TABLE "produto" ADD CONSTRAINT "ck_produto_preco" CHECK ("preco" >= 0);
ALTER TABLE "produto" ADD CONSTRAINT "ck_produto_estoque" CHECK ("estoque" IS NULL OR "estoque" >= 0);
ALTER TABLE "item_pedido" ADD CONSTRAINT "ck_item_pedido_quantidade" CHECK ("quantidade" >= 1);
ALTER TABLE "pedido" ADD CONSTRAINT "ck_pedido_total" CHECK ("total" >= 0);
ALTER TABLE "pacote_diarias" ADD CONSTRAINT "ck_pacote_diarias" CHECK ("diarias_total" >= 1 AND "diarias_usadas" >= 0 AND "diarias_usadas" <= "diarias_total");
-- Pagamento de exatamente uma cobrança: agendamento, assinatura, pedido ou pacote (RC-27 ampliada).
-- Visitas com vários serviços, recursos extras ao mesmo tempo, planos mensais das empresas para os
-- clientes e renovação automática do PANTERA. A nota fiscal do pagamento nunca foi preenchida e sai.
-- CreateEnum
CREATE TYPE "status_assinatura_cliente" AS ENUM ('PENDENTE', 'ATIVA', 'ATRASADA', 'CANCELADA');

-- AlterTable
ALTER TABLE "agendamento" ADD COLUMN     "assinatura_cliente_id" UUID,
ADD COLUMN     "visita_id" UUID;

-- AlterTable
ALTER TABLE "assinatura" ADD COLUMN     "gateway_id" VARCHAR(255);

-- AlterTable
ALTER TABLE "pagamento" DROP COLUMN "nota_fiscal_url",
ADD COLUMN     "assinatura_cliente_id" UUID;

-- CreateTable
CREATE TABLE "servico_recurso" (
    "servico_id" UUID NOT NULL,
    "recurso_id" UUID NOT NULL,

    CONSTRAINT "pk_servico_recurso" PRIMARY KEY ("servico_id","recurso_id")
);

-- CreateTable
CREATE TABLE "agendamento_recurso" (
    "agendamento_id" UUID NOT NULL,
    "recurso_id" UUID NOT NULL,
    "data_hora_inicio" TIMESTAMPTZ(6) NOT NULL,
    "data_hora_fim" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "pk_agendamento_recurso" PRIMARY KEY ("agendamento_id","recurso_id")
);

-- CreateTable
CREATE TABLE "solicitacao_adicional" (
    "solicitacao_id" UUID NOT NULL,
    "ordem" INTEGER NOT NULL,
    "servico_id" UUID NOT NULL,

    CONSTRAINT "pk_solicitacao_adicional" PRIMARY KEY ("solicitacao_id","ordem")
);

-- CreateTable
CREATE TABLE "plano_cliente" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "nome" VARCHAR(120) NOT NULL,
    "descricao" VARCHAR(500),
    "valor_mensal" DECIMAL(12,2) NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "empresa_id" UUID NOT NULL,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plano_cliente_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "item_plano_cliente" (
    "plano_id" UUID NOT NULL,
    "servico_id" UUID NOT NULL,
    "quantidade_mes" INTEGER NOT NULL,

    CONSTRAINT "pk_item_plano_cliente" PRIMARY KEY ("plano_id","servico_id")
);

-- CreateTable
CREATE TABLE "assinatura_cliente" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "status" "status_assinatura_cliente" NOT NULL DEFAULT 'PENDENTE',
    "gateway_id" VARCHAR(255),
    "url_autorizacao" VARCHAR(2048),
    "periodo_inicio" TIMESTAMPTZ(6),
    "periodo_ate" TIMESTAMPTZ(6),
    "cancelada_em" TIMESTAMPTZ(6),
    "plano_id" UUID NOT NULL,
    "pet_id" UUID NOT NULL,
    "tutor_id" UUID,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assinatura_cliente_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "assinatura_cliente_gateway_id_key" ON "assinatura_cliente"("gateway_id");

-- CreateIndex
CREATE INDEX "ix_assinatura_cliente_pet" ON "assinatura_cliente"("pet_id", "status");

-- CreateIndex
CREATE INDEX "ix_agendamento_visita" ON "agendamento"("visita_id");

-- CreateIndex
CREATE UNIQUE INDEX "assinatura_gateway_id_key" ON "assinatura"("gateway_id");

-- AddForeignKey
ALTER TABLE "agendamento" ADD CONSTRAINT "fk_agendamento_assinatura_cliente_id" FOREIGN KEY ("assinatura_cliente_id") REFERENCES "assinatura_cliente"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "pagamento" ADD CONSTRAINT "fk_pagamento_assinatura_cliente_id" FOREIGN KEY ("assinatura_cliente_id") REFERENCES "assinatura_cliente"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "servico_recurso" ADD CONSTRAINT "fk_servico_recurso_servico_id" FOREIGN KEY ("servico_id") REFERENCES "servico"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "servico_recurso" ADD CONSTRAINT "fk_servico_recurso_recurso_id" FOREIGN KEY ("recurso_id") REFERENCES "recurso"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "agendamento_recurso" ADD CONSTRAINT "fk_agendamento_recurso_agendamento_id" FOREIGN KEY ("agendamento_id") REFERENCES "agendamento"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "agendamento_recurso" ADD CONSTRAINT "fk_agendamento_recurso_recurso_id" FOREIGN KEY ("recurso_id") REFERENCES "recurso"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "solicitacao_adicional" ADD CONSTRAINT "fk_solicitacao_adicional_solicitacao_id" FOREIGN KEY ("solicitacao_id") REFERENCES "solicitacao_servico"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "solicitacao_adicional" ADD CONSTRAINT "fk_solicitacao_adicional_servico_id" FOREIGN KEY ("servico_id") REFERENCES "servico"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "plano_cliente" ADD CONSTRAINT "fk_plano_cliente_empresa_id" FOREIGN KEY ("empresa_id") REFERENCES "empresa_enterprise"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "item_plano_cliente" ADD CONSTRAINT "fk_item_plano_cliente_plano_id" FOREIGN KEY ("plano_id") REFERENCES "plano_cliente"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "item_plano_cliente" ADD CONSTRAINT "fk_item_plano_cliente_servico_id" FOREIGN KEY ("servico_id") REFERENCES "servico"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "assinatura_cliente" ADD CONSTRAINT "fk_assinatura_cliente_plano_id" FOREIGN KEY ("plano_id") REFERENCES "plano_cliente"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "assinatura_cliente" ADD CONSTRAINT "fk_assinatura_cliente_pet_id" FOREIGN KEY ("pet_id") REFERENCES "pet"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "assinatura_cliente" ADD CONSTRAINT "fk_assinatura_cliente_tutor_id" FOREIGN KEY ("tutor_id") REFERENCES "tutor"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

ALTER TABLE agendamento_recurso ADD CONSTRAINT ck_agendamento_recurso_intervalo CHECK (data_hora_fim > data_hora_inicio);
ALTER TABLE agendamento_recurso ADD CONSTRAINT ex_agendamento_recurso_extra EXCLUDE USING gist (recurso_id WITH =, tstzrange(data_hora_inicio, data_hora_fim) WITH &&);
ALTER TABLE item_plano_cliente ADD CONSTRAINT ck_item_plano_cliente_quantidade CHECK (quantidade_mes BETWEEN 1 AND 31);
ALTER TABLE plano_cliente ADD CONSTRAINT ck_plano_cliente_valor CHECK (valor_mensal >= 0);
ALTER TABLE solicitacao_adicional ADD CONSTRAINT ck_solicitacao_adicional_ordem CHECK (ordem BETWEEN 1 AND 5);

ALTER TABLE "pagamento" DROP CONSTRAINT "ck_pagamento_xor";
ALTER TABLE "pagamento" ADD CONSTRAINT "ck_pagamento_xor" CHECK (num_nonnulls("agendamento_id", "assinatura_id", "pedido_id", "pacote_id", "assinatura_cliente_id") = 1);
-- Recebido no local sempre tem quem marcou e o comprovante ou a justificativa.
ALTER TABLE "pagamento" ADD CONSTRAINT "ck_pagamento_no_local" CHECK (NOT "no_local" OR ("registrado_por_id" IS NOT NULL AND ("comprovante_url" IS NOT NULL OR "justificativa" IS NOT NULL)));

-- Numa estadia, a sala ou baia recebe vários pets até a capacidade (conferida pela API); fora
-- dela, continua um agendamento por vez em cada recurso.
ALTER TABLE agendamento DROP CONSTRAINT ex_agendamento_recurso;
ALTER TABLE agendamento ADD CONSTRAINT ex_agendamento_recurso EXCLUDE USING gist (recurso_id WITH =, tstzrange(data_hora_inicio, data_hora_fim) WITH &&) WHERE (status = 'AGENDADO' AND recurso_id IS NOT NULL AND NOT estadia);

-- Permissões novas (a API também sincroniza o catálogo ao subir; aqui entram antes, para os perfis).
INSERT INTO "permissao" ("codigo", "descricao", "modulo")
VALUES
  ('pagamento:registrar', 'Registrar pagamento recebido no local, com comprovante ou justificativa', 'financeiro'),
  ('produto:editar', 'Cadastrar e alterar produtos', 'atendimento'),
  ('pedido:gerenciar', 'Atender pedidos de produtos e vender no balcão', 'atendimento')
ON CONFLICT ("codigo") DO NOTHING;

-- Proprietário (de cada empresa) e o perfil global da conta da empresa recebem as três.
INSERT INTO "perfil_permissao" ("perfil_acesso_id", "permissao_id")
SELECT pa."id", p."id"
FROM "perfil_acesso" pa
CROSS JOIN "permissao" p
WHERE p."codigo" IN ('pagamento:registrar', 'produto:editar', 'pedido:gerenciar')
  AND (
    (pa."nome" = 'Proprietário' AND pa."escopo" = 'EMPRESA')
    OR (pa."nome" = 'Empresa' AND pa."escopo" = 'GLOBAL' AND pa."empresa_id" IS NULL)
  )
ON CONFLICT DO NOTHING;

-- A recepção recebe no local e atende os pedidos.
INSERT INTO "perfil_permissao" ("perfil_acesso_id", "permissao_id")
SELECT pa."id", p."id"
FROM "perfil_acesso" pa
CROSS JOIN "permissao" p
WHERE p."codigo" IN ('pagamento:registrar', 'pedido:gerenciar')
  AND pa."nome" = 'Atendente' AND pa."escopo" = 'EMPRESA'
ON CONFLICT DO NOTHING;

-- Perfil Administrador em cada empresa: tudo o que o Proprietário tem, menos pedir a exclusão da conta.
INSERT INTO "perfil_acesso" ("nome", "descricao", "escopo", "empresa_id")
SELECT 'Administrador', 'Acesso total à empresa, menos excluir a conta', 'EMPRESA', pa."empresa_id"
FROM "perfil_acesso" pa
WHERE pa."nome" = 'Proprietário' AND pa."escopo" = 'EMPRESA'
  AND NOT EXISTS (
    SELECT 1 FROM "perfil_acesso" outro
    WHERE outro."empresa_id" = pa."empresa_id" AND lower(outro."nome") = 'administrador'
  );

INSERT INTO "perfil_permissao" ("perfil_acesso_id", "permissao_id")
SELECT adm."id", pp."permissao_id"
FROM "perfil_acesso" adm
JOIN "perfil_acesso" dono ON dono."empresa_id" = adm."empresa_id" AND dono."nome" = 'Proprietário' AND dono."escopo" = 'EMPRESA'
JOIN "perfil_permissao" pp ON pp."perfil_acesso_id" = dono."id"
JOIN "permissao" p ON p."id" = pp."permissao_id"
WHERE adm."nome" = 'Administrador' AND adm."escopo" = 'EMPRESA'
  AND p."codigo" <> 'privacidade:solicitar'
ON CONFLICT DO NOTHING;

-- Funcionários que estavam com o perfil Proprietário passam para o Administrador.
UPDATE "usuario" u
SET "perfil_id" = adm."id"
FROM "funcionario_enterprise" f, "perfil_acesso" dono, "perfil_acesso" adm
WHERE f."id" = u."id"
  AND dono."id" = u."perfil_id" AND dono."nome" = 'Proprietário' AND dono."escopo" = 'EMPRESA'
  AND adm."empresa_id" = dono."empresa_id" AND adm."nome" = 'Administrador' AND adm."escopo" = 'EMPRESA';

-- Sem falecimento nem memorial de pet no produto: sai o que sobrou do UC-15 (fora da v1.0).
DROP TABLE item_memorial;
DROP TABLE memorial;
DROP TYPE tipo_item_memorial;
ALTER TABLE pet DROP COLUMN data_falecimento;
UPDATE pet SET status = 'ARQUIVADO' WHERE status = 'FALECIDO';
ALTER TYPE status_pet RENAME TO status_pet_antigo;
CREATE TYPE status_pet AS ENUM ('ATIVO', 'ARQUIVADO');
ALTER TABLE pet ALTER COLUMN status TYPE status_pet USING status::text::status_pet;
DROP TYPE status_pet_antigo;

-- Receita do Jaguara na administração (PANTERA, planos Enterprise e taxa da plataforma).
INSERT INTO "permissao" ("codigo", "descricao", "modulo")
VALUES ('admin:financeiro', 'Ver a receita do Jaguara: PANTERA, planos Enterprise e taxa', 'administracao')
ON CONFLICT ("codigo") DO NOTHING;
INSERT INTO "perfil_permissao" ("perfil_acesso_id", "permissao_id")
SELECT pa."id", p."id"
FROM "perfil_acesso" pa
CROSS JOIN "permissao" p
WHERE p."codigo" = 'admin:financeiro'
  AND pa."nome" = 'Administrador' AND pa."escopo" = 'GLOBAL' AND pa."empresa_id" IS NULL
ON CONFLICT DO NOTHING;

-- Pagamento pela página do Mercado Pago (o tutor escolhe o meio lá) e a conta do Jaguara
-- configurada pela administração, com as credenciais cifradas (uma linha só).
-- AlterEnum
ALTER TYPE "metodo_pagamento" ADD VALUE 'MERCADO_PAGO';

-- CreateTable
CREATE TABLE "configuracao_pagamento" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "access_token_cifrado" BYTEA,
    "webhook_segredo_cifrado" BYTEA,
    "client_id" VARCHAR(64),
    "client_secret_cifrado" BYTEA,
    "taxa_plataforma" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "conta_nome" VARCHAR(255),
    "conta_id" VARCHAR(64),
    "configurada_por_id" UUID,
    "atualizado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "configuracao_pagamento_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "configuracao_pagamento" ADD CONSTRAINT "fk_configuracao_pagamento_configurada_por_id" FOREIGN KEY ("configurada_por_id") REFERENCES "usuario"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE configuracao_pagamento ADD CONSTRAINT ck_configuracao_pagamento_unica CHECK (id = 1);
ALTER TABLE configuracao_pagamento ADD CONSTRAINT ck_configuracao_pagamento_taxa CHECK (taxa_plataforma BETWEEN 0 AND 30);

-- Dinheiro e preços (conta do Mercado Pago, preços e planos): permissão própria, que nasce só com
-- o Proprietário e a conta da empresa; o perfil Administrador da equipe não recebe.
INSERT INTO "permissao" ("codigo", "descricao", "modulo")
VALUES ('financeiro:configurar', 'Configurar recebimentos (conta do Mercado Pago), preços e planos; só o Proprietário dá', 'financeiro')
ON CONFLICT ("codigo") DO NOTHING;
INSERT INTO "perfil_permissao" ("perfil_acesso_id", "permissao_id")
SELECT pa."id", p."id"
FROM "perfil_acesso" pa
CROSS JOIN "permissao" p
WHERE p."codigo" = 'financeiro:configurar'
  AND (
    (pa."nome" = 'Proprietário' AND pa."escopo" = 'EMPRESA')
    OR (pa."nome" = 'Empresa' AND pa."escopo" = 'GLOBAL' AND pa."empresa_id" IS NULL)
  )
ON CONFLICT DO NOTHING;
