import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import evm from '@wormhole-foundation/sdk/evm';
import { WormholeSdkService } from './wormhole.sdk.service';
import { WormholeSdkConfig } from './wormholeSdkConfig';
import { CONFIG_OPTIONS, ServerStatus } from '../sdk/sdk.common';

describe('WormholeSdkService', () => {
  let service: WormholeSdkService;

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const module = await Test.createTestingModule({
      providers: [
        WormholeSdkService,
        ConfigService,
        {
          provide: CONFIG_OPTIONS,
          useValue: {
            wormholeNetwork: 'Testnet',
            // EVM only: lifecycle does not depend on the platforms.
            platformArray: [evm],
          } as WormholeSdkConfig,
        },
      ],
    }).compile();
    service = module.get(WormholeSdkService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should not be connected before onModuleInit', () => {
    expect(service.rpcServerStatus).toBe(ServerStatus.NotConnected);
    expect(() => service.rpcServer).toThrow(
      'Wormhole SDK Server is not initialized.',
    );
  });

  it('onModuleInit should create the Wormhole context for the network', async () => {
    await service.onModuleInit();

    expect(service.rpcServerStatus).toBe(ServerStatus.Connected);
    expect(service.rpcServer.network).toBe('Testnet');
    expect(service.rpcServer.config.api).toBe(
      'https://api.testnet.wormholescan.io',
    );
  });

  it('onApplicationShutdown should disconnect', async () => {
    await service.onModuleInit();

    service.onApplicationShutdown('SIGTERM');

    expect(service.rpcServerStatus).toBe(ServerStatus.NotConnected);
  });
});
