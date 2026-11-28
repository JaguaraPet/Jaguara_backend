-- Plantão (UC-24 FA7): o fim antes do início, ou igual a ele, quer dizer que o horário vira a noite
-- e termina no dia seguinte. A sobreposição continua conferida pela API (RN29).
ALTER TABLE horario_atuacao DROP CONSTRAINT ck_horario_intervalo;
