-- Planos da empresa (teste grátis, assinatura mensal e limites) e conta do Mercado Pago
-- conectada por OAuth, para o pagamento cair direto na empresa.
-- CreateEnum
CREATE TYPE "plano_empresa" AS ENUM ('ESSENCIAL', 'EQUIPE', 'CLINICA');

-- CreateEnum
CREATE TYPE "status_assinatura_empresa" AS ENUM ('TESTE', 'PENDENTE', 'ATIVA', 'ATRASADA', 'CANCELADA');

-- CreateTable
CREATE TABLE "assinatura_empresa" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "empresa_id" UUID NOT NULL,
    "plano" "plano_empresa" NOT NULL,
    "status" "status_assinatura_empresa" NOT NULL,
    "teste_ate" TIMESTAMPTZ(6) NOT NULL,
    "periodo_ate" TIMESTAMPTZ(6),
    "gateway_id" VARCHAR(255),
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assinatura_empresa_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conta_recebimento" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "empresa_id" UUID NOT NULL,
    "conta_gateway_id" VARCHAR(64) NOT NULL,
    "token_cifrado" BYTEA NOT NULL,
    "renovacao_cifrada" BYTEA,
    "expira_em" TIMESTAMPTZ(6) NOT NULL,
    "conectada_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conta_recebimento_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "assinatura_empresa_empresa_id_key" ON "assinatura_empresa"("empresa_id");

-- CreateIndex
CREATE UNIQUE INDEX "assinatura_empresa_gateway_id_key" ON "assinatura_empresa"("gateway_id");

-- CreateIndex
CREATE UNIQUE INDEX "conta_recebimento_empresa_id_key" ON "conta_recebimento"("empresa_id");

-- AddForeignKey
ALTER TABLE "assinatura_empresa" ADD CONSTRAINT "fk_assinatura_empresa_empresa_id" FOREIGN KEY ("empresa_id") REFERENCES "empresa_enterprise"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "conta_recebimento" ADD CONSTRAINT "fk_conta_recebimento_empresa_id" FOREIGN KEY ("empresa_id") REFERENCES "empresa_enterprise"("id") ON DELETE CASCADE ON UPDATE NO ACTION;

