import { Test, TestingModule } from '@nestjs/testing';
import { Logger, RequestMethod } from '@nestjs/common';
import {
  METHOD_METADATA,
  PATH_METADATA,
  VERSION_METADATA,
} from '@nestjs/common/constants';
import { firstValueFrom } from 'rxjs';
import { BitcoinController } from './bitcoin.controller';
import { BitcoinService } from './bitcoin.service';
import { BitcoinSdkService } from '../bitcoinsdk/bitcoin.sdk.service';
import { BitcoinSdkConfig } from '../bitcoinsdk/bitcoinSdkConfig';
import { CONFIG_OPTIONS } from '../sdk/sdk.common';
import {
  GENESIS_DATE_ISO,
  GENESIS_HASH,
  mockGenesisHeader,
} from '../bitcoinsdk/__testutil__/bitcoin.testhelper';

describe('BitcoinController', () => {
  let controller: BitcoinController;
  let service: BitcoinService;
  let bitcoinSdkService: BitcoinSdkService;

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    const module: TestingModule = await Test.createTestingModule({
      controllers: [BitcoinController],
      providers: [
        BitcoinService,
        BitcoinSdkService,
        {
          provide: CONFIG_OPTIONS,
          useValue: {
            rpcServerUrl: 'https://btc.example.com/',
            network: 'bitcoin',
            apiKey: 'fakebitcoinapikey',
          } as BitcoinSdkConfig,
        },
      ],
    }).compile();

    controller = module.get<BitcoinController>(BitcoinController);
    service = module.get<BitcoinService>(BitcoinService);
    bitcoinSdkService = module.get<BitcoinSdkService>(BitcoinSdkService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
    expect(service).toBeDefined();
    expect(bitcoinSdkService).toBeDefined();
  });

  describe('routes', () => {
    it('should be mounted at /bitcoin', () => {
      expect(Reflect.getMetadata(PATH_METADATA, BitcoinController)).toBe(
        '/bitcoin',
      );
    });

    it.each([
      ['getServerStatus', '/server-status'],
      ['getBlockNumber', '/block-number'],
      ['getFinalizedBlock', '/finalized-block'],
    ] as const)('%s should be GET /v1/bitcoin%s', (method, path) => {
      const handler = BitcoinController.prototype[method];
      expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
      expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(
        RequestMethod.GET,
      );
      expect(Reflect.getMetadata(VERSION_METADATA, handler)).toBe('1');
    });
  });

  it('getServerStatus() should return the RPC server status', () => {
    const sdkMock = jest
      .spyOn(bitcoinSdkService, 'rpcServerStatus', 'get')
      .mockReturnValue('Connected');

    expect(controller.getServerStatus()).toBe('Connected');
    expect(sdkMock).toHaveBeenCalledTimes(1);
  });

  it('getBlockNumber() should emit the latest block number', async () => {
    const sdkMock = jest
      .spyOn(bitcoinSdkService, 'getBlockNumber')
      .mockResolvedValue(840000);

    await expect(firstValueFrom(controller.getBlockNumber())).resolves.toEqual({
      blockNumber: 840000,
    });
    expect(sdkMock).toHaveBeenCalledTimes(1);
  });

  it('getFinalizedBlock() should emit the latest finalized block', async () => {
    const sdkMock = jest
      .spyOn(bitcoinSdkService, 'getFinalizedBlock')
      .mockResolvedValue(mockGenesisHeader());

    await expect(
      firstValueFrom(controller.getFinalizedBlock()),
    ).resolves.toEqual({
      blockNumber: 0,
      date: GENESIS_DATE_ISO,
      hash: GENESIS_HASH,
    });
    expect(sdkMock).toHaveBeenCalledTimes(1);
  });
});
