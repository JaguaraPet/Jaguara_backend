-- Cadastro seguro da empresa: CNPJ conferido na base pública, verificação antes de aparecer
-- na busca e contestação de CNPJ já cadastrado. As empresas existentes ficam verificadas.
-- CreateEnum
CREATE TYPE "status_verificacao" AS ENUM ('EM_VERIFICACAO', 'VERIFICADA', 'RECUSADA');

-- AlterTable
ALTER TABLE "empresa_enterprise" ADD COLUMN     "cnae" CHAR(7),
ADD COLUMN     "responsavel_nome" VARCHAR(255),
ADD COLUMN     "verificacao" "status_verificacao" NOT NULL DEFAULT 'VERIFICADA',
ADD COLUMN     "verificacao_motivo" VARCHAR(500),
ADD COLUMN     "verificada_em" TIMESTAMPTZ(6);

-- CreateTable
CREATE TABLE "contestacao_cnpj" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "cnpj" CHAR(14) NOT NULL,
    "nome" VARCHAR(255) NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "telefone" VARCHAR(20),
    "mensagem" VARCHAR(2000) NOT NULL,
    "resolvida_em" TIMESTAMPTZ(6),
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contestacao_cnpj_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ix_contestacao_cnpj" ON "contestacao_cnpj"("cnpj");

