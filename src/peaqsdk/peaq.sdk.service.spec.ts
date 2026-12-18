import { Test, TestingModule } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Sdk } from '@peaq-network/sdk';
import { PeaqSdkService } from './peaq.sdk.service';
import { PeaqSdkConfig } from './peaqSdkConfig';
import { CONFIG_OPTIONS, ServerStatus } from '../sdk/sdk.common';

const DEFAULT_WSS_URL = 'wss://quicknode1.peaq.xyz';

describe('PeaqSdkService', () => {
  let createInstance: jest.SpiedFunction<typeof Sdk.createInstance>;
  let fakeSdk: { connect: jest.Mock; disconnect: jest.Mock };

  const createService = async (
    env: Record<string, string | undefined> = {},
  ): Promise<PeaqSdkService> => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PeaqSdkService,
        {
          provide: CONFIG_OPTIONS,
          useValue: { wssServerUrl: DEFAULT_WSS_URL } as PeaqSdkConfig,
        },
        {
          provide: ConfigService,
          useValue: { get: jest.fn((key: string) => env[key]) },
        },
      ],
    }).compile();
    return module.get<PeaqSdkService>(PeaqSdkService);
  };

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    fakeSdk = {
      connect: jest.fn().mockResolvedValue(undefined),
      disconnect: jest.fn().mockResolvedValue(undefined),
    };
    createInstance = jest
      .spyOn(Sdk, 'createInstance')
      .mockResolvedValue(fakeSdk as unknown as Sdk);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should not connect before onModuleInit', async () => {
    const service = await createService();

    expect(createInstance).not.toHaveBeenCalled();
    expect(service.rpcServerStatus).toBe(ServerStatus.NotConnected);
  });

  it('onModuleInit should connect to the configured wss url', async () => {
    const service = await createService();

    await service.onModuleInit();

    expect(createInstance).toHaveBeenCalledWith({ baseUrl: DEFAULT_WSS_URL });
    expect(fakeSdk.connect).toHaveBeenCalledTimes(1);
    expect(service.rpcServerStatus).toBe(ServerStatus.Connected);
    expect(service.rpcServer).toBe(fakeSdk);
  });

  it('PEAQ_WSS_SERVER_URL should override the configured url', async () => {
    const service = await createService({
      PEAQ_WSS_SERVER_URL: 'ws://127.0.0.1:9944',
    });

    await service.onModuleInit();

    expect(createInstance).toHaveBeenCalledWith({
      baseUrl: 'ws://127.0.0.1:9944',
    });
  });

  it('onModuleInit should propagate connection errors', async () => {
    createInstance.mockRejectedValue(new Error('Connection error'));
    const service = await createService();

    await expect(service.onModuleInit()).rejects.toThrow('Connection error');
    expect(service.rpcServerStatus).toBe(ServerStatus.NotConnected);
  });

  it('onApplicationShutdown should disconnect', async () => {
    const service = await createService();
    await service.onModuleInit();

    await service.onApplicationShutdown('SIGTERM');

    expect(fakeSdk.disconnect).toHaveBeenCalledTimes(1);
    expect(service.rpcServerStatus).toBe(ServerStatus.NotConnected);
  });
});
