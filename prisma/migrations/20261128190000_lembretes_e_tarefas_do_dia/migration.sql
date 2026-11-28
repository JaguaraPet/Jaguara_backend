-- Lembretes por mais de um canal e com mais de um horário de aviso (ex.: 1 dia antes e na hora).
ALTER TABLE "configuracao_notificacao"
  ADD COLUMN "canais" canal_notificacao[] NOT NULL DEFAULT ARRAY['PUSH']::canal_notificacao[],
  ADD COLUMN "antecedencias" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[];
UPDATE "configuracao_notificacao" SET "canais" = ARRAY["canal"], "antecedencias" = ARRAY["antecedencia_minutos"];
ALTER TABLE "configuracao_notificacao" DROP COLUMN "canal", DROP COLUMN "antecedencia_minutos";

-- Quem da família faz cada tarefa do dia; sem ninguém escolhido, vale quem cuida do dia.
CREATE TABLE "tarefa_do_dia" (
    "pet_id" UUID NOT NULL,
    "data" DATE NOT NULL,
    "chave" VARCHAR(120) NOT NULL,
    "tutor_id" UUID NOT NULL,
    "definido_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tarefa_do_dia_pkey" PRIMARY KEY ("pet_id","data","chave")
);

ALTER TABLE "tarefa_do_dia" ADD CONSTRAINT "fk_tarefa_do_dia_pet_id" FOREIGN KEY ("pet_id") REFERENCES "pet"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "tarefa_do_dia" ADD CONSTRAINT "fk_tarefa_do_dia_tutor_id" FOREIGN KEY ("tutor_id") REFERENCES "tutor"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
