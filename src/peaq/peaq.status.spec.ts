import { Logger } from '@nestjs/common';
import { PeaqController } from './peaq.controller';
import { PeaqService } from './peaq.service';
import { PeaqSdkService } from '../peaqsdk/peaq.sdk.service';

describe('Peaq server status', () => {
  it('GET /v1/peaq/server-status should return the SDK status', () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const sdk = { rpcServerStatus: 'Connected' } as PeaqSdkService;
    const controller = new PeaqController(new PeaqService(sdk));

    expect(controller.getServerStatus()).toBe('Connected');
  });
});
