-- Peso registrado pela clínica no atendimento: entra na curva do tutor com outra cor.
ALTER TABLE "registro_peso" ADD COLUMN "empresa_id" UUID;
ALTER TABLE "registro_peso" ADD CONSTRAINT "fk_registro_peso_empresa_id" FOREIGN KEY ("empresa_id") REFERENCES "empresa_enterprise"("id") ON DELETE SET NULL ON UPDATE NO ACTION;
