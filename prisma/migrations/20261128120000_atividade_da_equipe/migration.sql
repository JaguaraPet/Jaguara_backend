-- Atividade da equipe: cada ação de quem usa a Enterprise fica registrada com a empresa.
-- AlterTable
ALTER TABLE "log_auditoria" ADD COLUMN     "empresa_id" UUID;

-- CreateIndex
CREATE INDEX "ix_log_auditoria_empresa" ON "log_auditoria"("empresa_id", "data_hora" DESC);
