-- Verificação em duas etapas: "lembrar deste dispositivo" por 30 dias. Só o hash do token fica no banco;
-- trocar a senha ou desligar a segunda etapa apaga todos.
CREATE TABLE "dispositivo_confiavel" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "token" VARCHAR(255) NOT NULL,
    "usuario_id" UUID NOT NULL,
    "dispositivo" VARCHAR(255),
    "expira_em" TIMESTAMPTZ(6) NOT NULL,
    "criado_em" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dispositivo_confiavel_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "dispositivo_confiavel_token_key" ON "dispositivo_confiavel"("token");
CREATE INDEX "ix_dispositivo_confiavel_usuario" ON "dispositivo_confiavel"("usuario_id");
ALTER TABLE "dispositivo_confiavel" ADD CONSTRAINT "fk_dispositivo_confiavel_usuario_id" FOREIGN KEY ("usuario_id") REFERENCES "usuario"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
