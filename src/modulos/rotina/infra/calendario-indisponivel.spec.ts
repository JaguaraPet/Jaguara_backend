import { ErroNegocio } from '../../../compartilhado/erros/erro-negocio';
import { CalendarioIndisponivel } from './provedor-calendario';

describe('CalendarioIndisponivel (produção sem as credenciais do Google)', () => {
  const provedor = new CalendarioIndisponivel();

  it('não abre o consentimento nem conecta uma conta de exemplo', async () => {
    expect(() => provedor.urlAutorizacao()).toThrow(ErroNegocio);
    await expect(provedor.trocarCodigo()).rejects.toMatchObject({
      codigo: 'CALENDARIO_INDISPONIVEL',
    });
  });

  it('não sincroniza', async () => {
    await expect(provedor.listarEventos()).rejects.toMatchObject({
      codigo: 'CALENDARIO_INDISPONIVEL',
    });
  });
});
