-- Testes de 27/11: o estoque ganha histórico (entrada, saída e contagem à mão, e a baixa da venda,
-- da reserva e da devolução, com o saldo depois de cada uma) e o mínimo para avisar; o pedido de
-- reembolso ganha a resposta da empresa e quem analisou.

CREATE TYPE "tipo_movimento_estoque" AS ENUM ('ENTRADA', 'SAIDA', 'CONTAGEM', 'VENDA', 'RESERVA', 'DEVOLUCAO');

-- Abaixo (ou igual) a este número, o produto aparece como "estoque baixo".
ALTER TABLE "produto" ADD COLUMN "estoque_minimo" INTEGER;
ALTER TABLE "produto" ADD CONSTRAINT ck_produto_estoque_minimo CHECK ("estoque_minimo" IS NULL OR "estoque_minimo" >= 0);

-- Cada movimentação, com sinal (+ entra, - sai) e o saldo depois dela. A contagem acerta o saldo
-- para o que foi contado na prateleira.
CREATE TABLE "movimento_estoque" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "produto_id" UUID NOT NULL,
    "tipo" "tipo_movimento_estoque" NOT NULL,
    "quantidade" INTEGER NOT NULL,
    "saldo" INTEGER NOT NULL,
    "motivo" VARCHAR(200),
    "usuario_id" UUID,
    "pedido_id" UUID,
    "atendimento_id" UUID,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pk_movimento_estoque" PRIMARY KEY ("id")
);

CREATE INDEX "ix_movimento_estoque_produto" ON "movimento_estoque"("produto_id", "criado_em" DESC);
ALTER TABLE "movimento_estoque" ADD CONSTRAINT ck_movimento_estoque_saldo CHECK ("saldo" >= 0);
ALTER TABLE "movimento_estoque" ADD CONSTRAINT ck_movimento_estoque_quantidade CHECK ("quantidade" <> 0 OR "tipo" = 'CONTAGEM');

ALTER TABLE "movimento_estoque" ADD CONSTRAINT "fk_movimento_estoque_produto_id" FOREIGN KEY ("produto_id") REFERENCES "produto"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "movimento_estoque" ADD CONSTRAINT "fk_movimento_estoque_usuario_id" FOREIGN KEY ("usuario_id") REFERENCES "usuario"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE "movimento_estoque" ADD CONSTRAINT "fk_movimento_estoque_pedido_id" FOREIGN KEY ("pedido_id") REFERENCES "pedido"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
ALTER TABLE "movimento_estoque" ADD CONSTRAINT "fk_movimento_estoque_atendimento_id" FOREIGN KEY ("atendimento_id") REFERENCES "atendimento"("id") ON DELETE SET NULL ON UPDATE NO ACTION;

-- Quem já controlava o estoque começa o histórico com a contagem de hoje.
INSERT INTO "movimento_estoque" ("produto_id", "tipo", "quantidade", "saldo", "motivo", "criado_em")
SELECT "id", 'CONTAGEM', "estoque", "estoque", 'Saldo no início do histórico', CURRENT_TIMESTAMP
FROM "produto" WHERE "estoque" IS NOT NULL;

-- Resposta ao pedido de reembolso (vai para o tutor) e quem da empresa analisou.
ALTER TABLE "solicitacao_reembolso" ADD COLUMN "resposta" VARCHAR(500);
ALTER TABLE "solicitacao_reembolso" ADD COLUMN "analisado_por_id" UUID;
ALTER TABLE "solicitacao_reembolso" ADD CONSTRAINT "fk_solicitacao_reembolso_analisado_por_id" FOREIGN KEY ("analisado_por_id") REFERENCES "usuario"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
