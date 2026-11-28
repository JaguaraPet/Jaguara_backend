-- Pet sitter por um período: um tutor do Jaguara cuida do pet entre as datas, depois de aceitar.
CREATE TYPE "status_cuidado" AS ENUM ('PENDENTE', 'ACEITO', 'RECUSADO', 'ENCERRADO');

CREATE TABLE "cuidado_temporario" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "pet_id" UUID NOT NULL,
    "tutor_id" UUID NOT NULL,
    "convidado_por_id" UUID NOT NULL,
    "inicio" DATE NOT NULL,
    "fim" DATE NOT NULL,
    "escopos" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "status_cuidado" NOT NULL DEFAULT 'PENDENTE',
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondido_em" TIMESTAMPTZ(6),

    CONSTRAINT "cuidado_temporario_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ix_cuidado_temporario_tutor" ON "cuidado_temporario"("tutor_id", "status");

ALTER TABLE "cuidado_temporario" ADD CONSTRAINT "fk_cuidado_temporario_pet_id" FOREIGN KEY ("pet_id") REFERENCES "pet"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "cuidado_temporario" ADD CONSTRAINT "fk_cuidado_temporario_tutor_id" FOREIGN KEY ("tutor_id") REFERENCES "tutor"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
ALTER TABLE "cuidado_temporario" ADD CONSTRAINT "fk_cuidado_temporario_convidado_por_id" FOREIGN KEY ("convidado_por_id") REFERENCES "tutor"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
