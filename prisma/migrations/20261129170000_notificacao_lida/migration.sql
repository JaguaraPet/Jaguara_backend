-- Aviso lido no sino do app (UC-31): vazio = não lido.
ALTER TABLE "notificacao" ADD COLUMN "lida_em" TIMESTAMPTZ(6);

-- Contagem de não lidas por destinatário.
CREATE INDEX "ix_notificacao_nao_lida" ON "notificacao"("destinatario_id") WHERE "status" = 'ENVIADA' AND "lida_em" IS NULL;
